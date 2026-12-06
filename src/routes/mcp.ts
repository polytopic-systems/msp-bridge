/**
 * Remote MCP endpoint (Streamable HTTP, stateless, JSON responses), authenticated by Clerk OAuth access tokens.
 *   POST /mcp                                          JSON-RPC (Bearer token, audience <SITE_URL>/mcp)
 *   GET|DELETE /mcp                                    405 (stateless: no SSE stream, no sessions)
 *   GET /.well-known/oauth-protected-resource[/mcp]    RFC 9728 metadata -> Clerk as authorization server
 *   GET /.well-known/oauth-authorization-server        Clerk's metadata, relayed for older clients
 */
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { clerkIssuer, memberships, protectedResourceMetadata, resourceUrl, unauthorizedMcp, verifyOAuth } from '../clerk';
import type { Env } from '../env';
import { ApiError, json } from '../http';
import { resolveAccount, serverFor } from '../mcp/server';
import { listAccountsFor } from '../store';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, GET, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, mcp-protocol-version, mcp-session-id, last-event-id',
  'access-control-expose-headers': 'WWW-Authenticate, Mcp-Session-Id',
  'access-control-max-age': '86400',
};

function withCors(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
  return out;
}

export async function handleMcp(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (env.RL_MCP) {
    const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
    if (!(await env.RL_MCP.limit({ key: ip })).success) return withCors(json({ error: { code: 'rate_limited', message: 'Too many requests.' } }, 429));
  }
  const identity = await verifyOAuth(req, env);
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

  const members = await memberships(env, identity.userId);
  const accounts = await listAccountsFor(env, members.map((m) => m.tenantId));
  const msg = body as { method?: string; params?: { name?: string; arguments?: Record<string, unknown> } };
  const requested = msg.method === 'tools/call' ? msg.params?.arguments?.account : undefined;
  const base = { env, identity, memberships: members, accounts };
  const resolution = await resolveAccount(base, requested);

  const server = await serverFor(
    { ...base, requestId: req.headers.get('cf-ray'), waitUntil: (p) => ctx.waitUntil(p) },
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
