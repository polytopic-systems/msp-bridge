/**
 * Clerk: dashboard sessions, MCP OAuth access tokens, and organization memberships.
 *
 * Clerk is the OAuth authorization server for the MCP endpoint; this Worker is only the protected resource. It
 * verifies Clerk OAuth access tokens issued for `<SITE_URL>/mcp` (audience check), answers 401 with a pointer to its
 * RFC 9728 metadata, and serves that metadata. Pattern from Textyo (polytopic-systems/sms-relay, src/mcp/auth.ts).
 */
import { createClerkClient } from '@clerk/backend';
import type { Env } from './env';
import { ApiError, json } from './http';

export type Session = { userId: string; orgId: string | null; orgRole: string | null };

export type OAuthIdentity = {
  userId: string;
  /** `org_id` claim (JWT-format tokens with the user:org:read scope, where the user picked an org at consent). */
  orgId: string | null;
  clientId: string;
  scopes: string[];
  expiresAt?: number;
  token: string;
};

export const MCP_SCOPES = ['openid', 'profile', 'email', 'user:org:read'];
const CHALLENGE_SCOPES = ['profile', 'email', 'user:org:read'];

const origin = (env: Env) => env.SITE_URL.replace(/\/+$/, '');
export const resourceUrl = (env: Env) => `${origin(env)}/mcp`;
export const resourceMetadataUrl = (env: Env) => `${origin(env)}/.well-known/oauth-protected-resource/mcp`;

export function clerk(env: Env) {
  if (!env.CLERK_SECRET_KEY) throw new ApiError('not_configured', 'CLERK_SECRET_KEY is not set on this Worker.');
  return createClerkClient({
    secretKey: env.CLERK_SECRET_KEY,
    publishableKey: env.CLERK_PUBLISHABLE_KEY,
    jwtKey: env.CLERK_JWT_KEY || undefined,
  });
}

/** Clerk's Frontend API origin (the OAuth issuer), from the publishable key `pk_(test|live)_<base64("<host>$")>`. */
export function clerkIssuer(env: Env): string | null {
  const override = env.CLERK_FRONTEND_API?.trim();
  if (override) return /^https?:\/\//.test(override) ? override.replace(/\/+$/, '') : `https://${override}`;
  const m = /^pk_(?:test|live)_([A-Za-z0-9+/=_-]+)$/.exec(env.CLERK_PUBLISHABLE_KEY ?? '');
  if (!m) return null;
  let host: string;
  try {
    host = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    return null;
  }
  if (!host.endsWith('$')) return null;
  host = host.slice(0, -1);
  return /^[a-z0-9.-]+(:\d+)?$/i.test(host) ? `https://${host}` : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Dashboard sessions (Authorization: Bearer <Clerk session token> from Clerk.session.getToken())

export async function verifySession(req: Request, env: Env): Promise<Session> {
  const parties = (env.CLERK_AUTHORIZED_PARTIES ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  let state;
  try {
    state = await clerk(env).authenticateRequest(req, {
      acceptsToken: 'session_token',
      authorizedParties: parties.length ? parties : undefined,
    });
  } catch (e) {
    if (e instanceof ApiError) throw e;
    console.warn('session check threw', e instanceof Error ? e.name : 'unknown');
    throw new ApiError('unauthorized', 'Sign in to continue.');
  }
  if (!state.isAuthenticated) throw new ApiError('unauthorized', 'Sign in to continue.');
  const a = state.toAuth();
  if (!a.userId) throw new ApiError('unauthorized', 'Sign in to continue.');
  return { userId: a.userId, orgId: a.orgId ?? null, orgRole: a.orgRole ?? null };
}

// ---------------------------------------------------------------------------------------------------------------
// MCP OAuth

export function protectedResourceMetadata(env: Env) {
  const issuer = clerkIssuer(env);
  return {
    resource: resourceUrl(env),
    authorization_servers: issuer ? [issuer] : [],
    scopes_supported: MCP_SCOPES,
    bearer_methods_supported: ['header'],
    resource_name: 'MSP Bridge',
    resource_documentation: `${origin(env)}/`,
  };
}

export function unauthorizedMcp(env: Env, invalid: boolean): Response {
  const parts = [
    `resource_metadata="${resourceMetadataUrl(env)}"`,
    `scope="${CHALLENGE_SCOPES.join(' ')}"`,
    ...(invalid ? ['error="invalid_token"', 'error_description="The access token is missing, expired or not for this server."'] : []),
  ];
  return json(
    { error: { code: 'unauthorized', message: 'Sign in with OAuth to use MSP Bridge.' } },
    401,
    { 'www-authenticate': `Bearer ${parts.join(', ')}`, 'access-control-expose-headers': 'WWW-Authenticate' },
  );
}

function jwtClaim(token: string, claim: string): unknown {
  const parts = token.split('.');
  if (parts.length !== 3) return undefined;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))) as Record<string, unknown>;
    return payload[claim];
  } catch {
    return undefined;
  }
}

export async function verifyOAuth(req: Request, env: Env): Promise<OAuthIdentity | null> {
  const token = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];
  if (!token) return null;
  let state;
  try {
    state = await clerk(env).authenticateRequest(req, { acceptsToken: 'oauth_token', audience: resourceUrl(env) });
  } catch (e) {
    console.warn('mcp token check threw', e instanceof Error ? `${e.name}: ${e.message}` : 'unknown');
    return null;
  }
  if (!state.isAuthenticated) {
    console.warn('mcp token refused', state.reason ?? '-');
    return null;
  }
  const a = state.toAuth();
  if (a.tokenType !== 'oauth_token' || !a.userId) return null;
  // The org claim is only read from a token Clerk just verified.
  const org = jwtClaim(token, 'org_id');
  const exp = jwtClaim(token, 'exp');
  return {
    userId: a.userId,
    orgId: typeof org === 'string' && org.startsWith('org_') ? org : null,
    clientId: a.clientId ?? 'unknown',
    scopes: Array.isArray(a.scopes) ? a.scopes : [],
    expiresAt: typeof exp === 'number' ? exp : undefined,
    token,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Memberships (Backend API), cached in D1 so MCP calls don't hit Clerk every time

export type Membership = { tenantId: string; role: string; name: string | null; personal: boolean };

const MEMBERSHIP_TTL_MS = 5 * 60 * 1000;

export async function memberships(env: Env, userId: string, now = Date.now(), force = false): Promise<Membership[]> {
  const db = env.DB;
  if (!force) {
    const sync = await db.prepare('SELECT synced_at FROM membership_sync WHERE user_id = ?').bind(userId).first<{ synced_at: number }>();
    if (sync && now - sync.synced_at < MEMBERSHIP_TTL_MS) return readCached(env, userId);
  }
  let list: { tenantId: string; role: string; name: string | null }[];
  try {
    const res = await clerk(env).users.getOrganizationMembershipList({ userId, limit: 100 });
    list = res.data.map((m) => ({ tenantId: m.organization.id, role: m.role, name: m.organization.name ?? null }));
  } catch (e) {
    if (e instanceof ApiError) throw e;
    console.warn('membership sync failed', e instanceof Error ? e.name : 'unknown');
    // Clerk unreachable: fall back to what we last saw, if anything.
    return readCached(env, userId);
  }
  const stmts = [
    db.prepare('DELETE FROM memberships WHERE user_id = ?').bind(userId),
    db
      .prepare(`INSERT INTO memberships (user_id, tenant_id, role, tenant_name, checked_at) VALUES (?1, ?1, 'owner', 'Personal', ?2)`)
      .bind(userId, now),
    ...list.map((m) =>
      db
        .prepare('INSERT INTO memberships (user_id, tenant_id, role, tenant_name, checked_at) VALUES (?, ?, ?, ?, ?)')
        .bind(userId, m.tenantId, m.role, m.name, now),
    ),
    db
      .prepare('INSERT INTO membership_sync (user_id, synced_at) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET synced_at = excluded.synced_at')
      .bind(userId, now),
  ];
  await db.batch(stmts);
  return readCached(env, userId);
}

async function readCached(env: Env, userId: string): Promise<Membership[]> {
  const { results } = await env.DB.prepare(
    'SELECT tenant_id, role, tenant_name FROM memberships WHERE user_id = ? ORDER BY CASE WHEN tenant_id = user_id THEN 0 ELSE 1 END, tenant_name',
  )
    .bind(userId)
    .all<{ tenant_id: string; role: string; tenant_name: string | null }>();
  const out = results.map((r) => ({ tenantId: r.tenant_id, role: r.role, name: r.tenant_name, personal: r.tenant_id === userId }));
  if (!out.some((m) => m.personal)) out.unshift({ tenantId: userId, role: 'owner', name: 'Personal', personal: true });
  return out;
}

export const isAdminRole = (role: string | null | undefined) => role === 'owner' || role === 'org:admin';
