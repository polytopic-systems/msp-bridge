/**
 * Remote MCP endpoint (Streamable HTTP, stateless, JSON responses), authenticated by Clerk OAuth access tokens.
 *   POST /mcp                                          JSON-RPC (Bearer token, audience <SITE_URL>/mcp)
 *                                                      or, without sign-in, X-Firewalla-MSP-Token + X-Firewalla-MSP-Domain
 *   GET|DELETE /mcp                                    405 (stateless: no SSE stream, no sessions)
 *   GET /.well-known/oauth-protected-resource[/mcp]    RFC 9728 metadata -> Clerk as authorization server
 *   GET /.well-known/oauth-authorization-server        Clerk's metadata, relayed for older clients
 */
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { clerkIssuer, memberships, protectedResourceMetadata, resourceUrl, unauthorizedMcp, verifyOAuth } from '../clerk';
import type { Env } from '../env';
import { ApiError, json } from '../http';
import { resolveAccount, serverFor } from '../mcp/server';
import { listAccountsFor, normalizeBox, normalizeMspDomain, normalizeToken, type AccountRow } from '../store';
import type { Membership, OAuthIdentity } from '../clerk';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, GET, DELETE, OPTIONS',
  'access-control-allow-headers':
    'authorization, content-type, mcp-protocol-version, mcp-session-id, last-event-id, x-firewalla-msp-token, x-firewalla-msp-domain, x-firewalla-box-id, x-firewalla-default-box-id, x-firewalla-write-tools',
  'access-control-expose-headers': 'WWW-Authenticate, Mcp-Session-Id',
  'access-control-max-age': '86400',
};

function withCors(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
  return out;
}

export const TOKEN_HEADER = 'x-firewalla-msp-token';
const DIRECT_TENANT = 'direct';

type Direct = { token: string; identity: OAuthIdentity; membership: Membership; account: AccountRow };

/**
 * Token-header mode: a client that sends its own Firewalla MSP API token and domain skips sign-in. The token is used
 * for this request only: never stored, logged or written to the audit log. Write tools only with
 * X-Firewalla-Write-Tools: true. Off when the MCP_TOKEN_HEADER variable is "off".
 */
export function directCredentials(req: Request, env: Env): Direct | null {
  if (!req.headers.has(TOKEN_HEADER)) return null;
  if ((env.MCP_TOKEN_HEADER ?? '').trim().toLowerCase() === 'off') throw new ApiError('forbidden', 'This server does not accept MSP tokens in headers. Sign in instead.');
  const token = normalizeToken(req.headers.get(TOKEN_HEADER));
  if (!req.headers.get('x-firewalla-msp-domain')) throw new ApiError('bad_request', 'Send X-Firewalla-MSP-Domain (yourname.firewalla.net) with X-Firewalla-MSP-Token.');
  const domain = normalizeMspDomain(req.headers.get('x-firewalla-msp-domain'));
  const account: AccountRow = {
    id: DIRECT_TENANT,
    tenant_id: DIRECT_TENANT,
    name: domain,
    slug: DIRECT_TENANT,
    msp_domain: domain,
    box_id: normalizeBox(req.headers.get('x-firewalla-box-id'), 'X-Firewalla-Box-Id'),
    default_box_id: normalizeBox(req.headers.get('x-firewalla-default-box-id'), 'X-Firewalla-Default-Box-Id'),
    write_enabled: (req.headers.get('x-firewalla-write-tools') ?? '').trim().toLowerCase() === 'true' ? 1 : 0,
    token_ct: '',
    token_hint: token.slice(-4),
    key_id: '',
    created_by: DIRECT_TENANT,
    created_at: 0,
    updated_at: 0,
    verified_at: null,
  };
  return {
    token,
    identity: { userId: DIRECT_TENANT, orgId: null, clientId: 'token-header', scopes: [], token: '' },
    membership: { tenantId: DIRECT_TENANT, role: 'org:admin', name: 'Token header', personal: false },
    account,
  };
}

export async function handleMcp(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (env.RL_MCP) {
    const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
    if (!(await env.RL_MCP.limit({ key: ip })).success) return withCors(json({ error: { code: 'rate_limited', message: 'Too many requests.' } }, 429));
  }
  let direct: Direct | null;
  try {
    direct = directCredentials(req, env);
  } catch (e) {
    const message = e instanceof ApiError ? e.message : 'Bad token headers.';
    return withCors(json({ jsonrpc: '2.0', error: { code: -32001, message }, id: null }, e instanceof ApiError && e.code === 'forbidden' ? 403 : 400));
  }
  const identity = direct ? direct.identity : await verifyOAuth(req, env);
  if (!identity) return withCors(unauthorizedMcp(env, req.headers.has('authorization')));
  if (req.method !== 'POST') {
    return withCors(new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null }), {
      status: 405,
      headers: { allow: 'POST', 'content-type': 'application/json' },
    }));
  }

  let body: unknown;
  try {
    const raw = await req.text();
    if (raw.length > 1_000_000) throw new Error('too large');
    body = JSON.parse(raw);
  } catch {
    return withCors(json({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null }, 400));
  }
  if (Array.isArray(body)) {
    return withCors(json({ jsonrpc: '2.0', error: { code: -32600, message: 'Batch requests are not supported.' }, id: null }, 400));
  }

  const members = direct ? [direct.membership] : await memberships(env, identity.userId);
  const accounts = direct ? [direct.account] : await listAccountsFor(env, members.map((m) => m.tenantId));
  const msg = body as { method?: string; params?: { name?: string; arguments?: Record<string, unknown> } };
  const requested = msg.method === 'tools/call' ? msg.params?.arguments?.account : undefined;
  const base = { env, identity, memberships: members, accounts };
  const resolution = direct ? ({ ok: true, account: direct.account, membership: direct.membership } as const) : await resolveAccount(base, requested);

  const server = await serverFor(
    { ...base, requestId: req.headers.get('cf-ray'), waitUntil: (p) => ctx.waitUntil(p), direct: direct ? { token: direct.token } : undefined },
    resolution,
  );
  const host = new URL(env.SITE_URL).host;
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    allowedHosts: env.SITE_ENV === 'production' ? [host] : [host, 'localhost:8787', '127.0.0.1:8787'],
    enableDnsRebindingProtection: true,
  });
  await server.connect(transport);
  try {
    const res = await transport.handleRequest(req, {
      parsedBody: body,
      authInfo: {
        token: identity.token,
        clientId: identity.clientId,
        scopes: identity.scopes,
        expiresAt: identity.expiresAt,
        resource: new URL(resourceUrl(env)),
        extra: { userId: identity.userId, orgId: identity.orgId },
      },
    });
    return withCors(res);
  } finally {
    ctx.waitUntil(server.close().catch(() => undefined));
  }
}

export function handleResourceMetadata(env: Env): Response {
  return json(protectedResourceMetadata(env), 200, { 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' });
}

export async function handleAuthServerMetadata(env: Env): Promise<Response> {
  const issuer = clerkIssuer(env);
  if (!issuer) throw new ApiError('not_found', 'No authorization server configured.');
  const res = await fetch(`${issuer}/.well-known/oauth-authorization-server`, { headers: { accept: 'application/json' } });
  if (!res.ok) {
    await res.body?.cancel();
    throw new ApiError('server_error', 'Could not load the authorization server metadata.');
  }
  return json(await res.json(), 200, { 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' });
}
