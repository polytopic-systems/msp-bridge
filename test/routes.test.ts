/** Every site and dashboard API route through the Worker's fetch handler, with Clerk and Firewalla faked. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { ApiError } from '../src/http';
import { fakeD1 } from './d1';

const session = vi.hoisted(() => ({ current: null as null | { userId: string; orgId: string | null; orgRole: string | null } }));

vi.mock('../src/clerk', async (orig) => {
  const real = await orig<typeof import('../src/clerk')>();
  return {
    ...real,
    verifySession: async () => {
      if (!session.current) throw new ApiError('unauthorized', 'Sign in to continue.');
      return session.current;
    },
    verifyOAuth: async () => null,
    clerk: () => ({
      users: {
        getUserList: async ({ userId }: { userId: string[] }) => ({
          data: userId.map((id) => ({ id, firstName: 'Pat', lastName: 'Admin', primaryEmailAddressId: 'e1', emailAddresses: [{ id: 'e1', emailAddress: 'pat@example.com' }] })),
        }),
      },
    }),
  };
});

const { default: worker } = await import('../src/index');

const SITE = 'https://msp-bridge.test';
const TOKEN = 'fw-route-token-abcdefghijklmnop';
const GID = 'aaaaaaaa-1111-2222-3333-444444444444';
let env: Env;
let fwCalls: string[];
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext;

const ADMIN = { userId: 'user_admin', orgId: 'org_a', orgRole: 'org:admin' };
const MEMBER = { userId: 'user_member', orgId: 'org_a', orgRole: 'org:member' };
const OTHER_ADMIN = { userId: 'user_other', orgId: 'org_b', orgRole: 'org:admin' };

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await worker.fetch(
    new Request(`${SITE}${path}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: 'Bearer session', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
    ctx,
  );
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, json, text, headers: res.headers };
}

beforeEach(() => {
  env = {
    DB: fakeD1(),
    SITE_ENV: 'staging',
    SITE_URL: SITE,
    CLERK_PUBLISHABLE_KEY: 'pk_test_ZW1pbmVudC1tYWdwaWUtNDIyOC5jbGVyay5hY2NvdW50cy5kZXYk',
    CLERK_AUTHORIZED_PARTIES: SITE,
    CLERK_SECRET_KEY: 'sk_test_x',
    MASTER_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'),
  };
  fwCalls = [];
  session.current = ADMIN;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    fwCalls.push(`${req.method} ${req.url} ${req.headers.get('authorization')}`);
    if (req.headers.get('authorization') !== `Token ${TOKEN}` && req.headers.get('authorization') !== `Token ${TOKEN}-new`) {
      return Response.json({ error: 'unauthorized' }, { status: 401 });
    }
    return Response.json([{ gid: GID, name: 'Office', model: 'gold', online: true }]);
  });
});
afterEach(() => vi.unstubAllGlobals());

async function addAccount(extra: Record<string, unknown> = {}) {
  const r = await call('POST', '/api/accounts', { name: 'Harbor Dental', msp_domain: 'https://Acme.firewalla.net/', token: TOKEN, ...extra });
  expect(r.status).toBe(201);
  return r.json.account;
}

describe('site', () => {
  it('serves the pages and static files with security headers', async () => {
    for (const [path, type] of [
      ['/', 'text/html'],
      ['/app', 'text/html'],
      ['/site.css', 'text/css'],
      ['/app.js', 'text/javascript'],
      ['/favicon.svg', 'image/svg+xml'],
      ['/robots.txt', 'text/plain'],
    ]) {
      const r = await call('GET', path);
      expect(r.status, path).toBe(200);
      expect(r.headers.get('content-type'), path).toContain(type);
      expect(r.headers.get('x-robots-tag'), path).toBe('noindex, nofollow');
    }
    const home = await call('GET', '/');
    expect(home.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(home.text).toContain(`${SITE}/mcp`);
    expect(home.text).not.toContain('{{');
    const app = await call('GET', '/app');
    expect(app.text).toContain(env.CLERK_PUBLISHABLE_KEY);
    expect((await call('GET', '/robots.txt')).text).toContain('Disallow: /');
  });

  it('answers health, discovery and 404', async () => {
    expect((await call('GET', '/healthz')).json).toEqual({ ok: true });
    const meta = await call('GET', '/.well-known/oauth-protected-resource/mcp');
    expect(meta.json.resource).toBe(`${SITE}/mcp`);
    expect(meta.json.authorization_servers).toEqual(['https://eminent-magpie-4228.clerk.accounts.dev']);
    expect((await call('GET', '/.well-known/oauth-protected-resource')).json.resource).toBe(`${SITE}/mcp`);
    expect((await call('GET', '/nope')).status).toBe(404);
    expect((await call('POST', '/')).status).toBe(404);
  });

  it('redirects /privacy and /docs, serves docs from assets with the docs CSP', async () => {
    const p = await worker.fetch(new Request(`${SITE}/privacy`), env, ctx);
    expect(p.status).toBe(301);
    expect(p.headers.get('location')).toBe(`${SITE}/docs/privacy/`);
    const d = await worker.fetch(new Request(`${SITE}/docs`), env, ctx);
    expect(d.headers.get('location')).toBe(`${SITE}/docs/`);
    expect((await call('GET', '/docs/')).status).toBe(404);
    env.ASSETS = { fetch: async () => new Response('<h1>Privacy</h1>', { headers: { 'content-type': 'text/html; charset=utf-8' } }) } as unknown as Fetcher;
    const page = await call('GET', '/docs/privacy/');
    expect(page.status).toBe(200);
    expect(page.text).toContain('Privacy');
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(page.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('shows the GitHub badge, with the star count only when GitHub returns one', async () => {
    const home = await call('GET', '/');
    expect(home.text).toContain('href="https://github.com/polytopic-systems/msp-bridge"');
    expect(home.text).not.toContain('gh-count');
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) =>
      String(input).startsWith('https://api.github.com/repos/polytopic-systems/msp-bridge')
        ? Response.json({ private: false, stargazers_count: 1234 })
        : new Response('nope', { status: 404 }),
    );
    const withStars = await call('GET', '/');
    expect(withStars.text).toContain('1.2k');
    expect(withStars.text).toContain('aria-label="1234 GitHub stars"');
  });

  it('guards /mcp: CORS preflight, 401 with the metadata pointer', async () => {
    expect((await call('OPTIONS', '/mcp')).status).toBe(204);
    const r = await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(r.status).toBe(401);
    expect(r.headers.get('www-authenticate')).toContain(`resource_metadata="${SITE}/.well-known/oauth-protected-resource/mcp"`);
  });
});

describe('dashboard API', () => {
  it('public config needs no session; everything else does', async () => {
    session.current = null;
    expect((await call('GET', '/api/config')).json.mcp_url).toBe(`${SITE}/mcp`);
    for (const [m, p] of [['GET', '/api/me'], ['GET', '/api/accounts'], ['GET', '/api/audit'], ['GET', '/api/settings']]) {
      expect((await call(m, p)).status, p).toBe(401);
    }
  });

  it('reports who is signed in', async () => {
    expect((await call('GET', '/api/me')).json).toMatchObject({ tenant_id: 'org_a', admin: true, role: 'org:admin', personal: false });
    session.current = MEMBER;
    expect((await call('GET', '/api/me')).json).toMatchObject({ admin: false, role: 'org:member' });
    session.current = { userId: 'user_solo', orgId: null, orgRole: null };
    expect((await call('GET', '/api/me')).json).toMatchObject({ tenant_id: 'user_solo', personal: true, admin: true });
  });

  it('checks credentials without saving, and refuses a bad token or domain', async () => {
    const ok = await call('POST', '/api/accounts/test', { msp_domain: 'acme.firewalla.net', token: TOKEN });
    expect(ok.json.boxes[0].gid).toBe(GID);
    expect((await call('GET', '/api/accounts')).json.accounts).toHaveLength(0);
    expect((await call('POST', '/api/accounts/test', { msp_domain: 'acme.firewalla.net', token: 'wrong-token-0123456789' })).status).toBe(400);
    const evil = await call('POST', '/api/accounts/test', { msp_domain: 'evil.example.com', token: TOKEN });
    expect(evil.status).toBe(400);
    expect(fwCalls.some((c) => c.includes('evil.example.com'))).toBe(false);
  });

  it('adds an account sealed, never returns the token, and makes it the default', async () => {
    const acct = await addAccount({ box_id: GID, write_enabled: true });
    expect(acct).toMatchObject({ name: 'Harbor Dental', slug: 'harbor-dental', msp_domain: 'acme.firewalla.net', box_id: GID, write_enabled: true, token_hint: 'mnop' });
    expect(JSON.stringify(acct)).not.toContain(TOKEN);
    const raw = (env.DB as any).raw.prepare('SELECT token_ct FROM msp_accounts').get();
    expect(raw.token_ct).not.toContain(TOKEN);
    expect(raw.token_ct.startsWith('v1.')).toBe(true);
    const list = await call('GET', '/api/accounts');
    expect(list.json.default_account_id).toBe(acct.id);
    expect(JSON.stringify(list.json)).not.toContain(TOKEN);
  });

  it('refuses a box that is not on the account, and a duplicate name gets its own slug', async () => {
    expect((await call('POST', '/api/accounts', { name: 'X', msp_domain: 'acme.firewalla.net', token: TOKEN, box_id: 'bbbbbbbb-0000-0000-0000-000000000000' })).status).toBe(400);
    await addAccount();
    expect((await addAccount()).slug).toBe('harbor-dental-2');
  });

  it('lets only admins change accounts and settings', async () => {
    const acct = await addAccount();
    session.current = MEMBER;
    expect((await call('GET', '/api/accounts')).json.accounts).toHaveLength(1);
    expect((await call('POST', '/api/accounts', { name: 'Y', msp_domain: 'acme.firewalla.net', token: TOKEN })).status).toBe(403);
    expect((await call('PATCH', `/api/accounts/${acct.id}`, { name: 'Z' })).status).toBe(403);
    expect((await call('DELETE', `/api/accounts/${acct.id}`)).status).toBe(403);
    expect((await call('POST', `/api/accounts/${acct.id}/verify`)).status).toBe(403);
    expect((await call('PUT', '/api/settings', { audit_enabled: false })).status).toBe(403);
    expect((await call('GET', '/api/settings')).status).toBe(200);
    expect((await call('GET', '/api/audit')).status).toBe(200);
  });

  it('keeps organizations apart', async () => {
    const acct = await addAccount();
    session.current = OTHER_ADMIN;
    expect((await call('GET', '/api/accounts')).json.accounts).toHaveLength(0);
    expect((await call('PATCH', `/api/accounts/${acct.id}`, { name: 'Mine now' })).status).toBe(404);
    expect((await call('DELETE', `/api/accounts/${acct.id}`)).status).toBe(404);
    expect((await call('PUT', '/api/settings', { default_account_id: acct.id })).status).toBe(404);
    expect((await call('GET', '/api/audit')).json.entries).toHaveLength(0);
  });

  it('edits, rotates (checking the new token first), verifies and removes', async () => {
    const acct = await addAccount();
    const renamed = await call('PATCH', `/api/accounts/${acct.id}`, { name: 'Harbor Dental HQ', write_enabled: true, default_box_id: GID });
    expect(renamed.json.account).toMatchObject({ name: 'Harbor Dental HQ', write_enabled: true, default_box_id: GID, slug: 'harbor-dental' });
    expect((await call('PATCH', `/api/accounts/${acct.id}`, { token: 'wrong-token-0123456789' })).status).toBe(400);
    const rotated = await call('PATCH', `/api/accounts/${acct.id}`, { token: `${TOKEN}-new` });
    expect(rotated.json.account.token_hint).toBe('-new');
    const v = await call('POST', `/api/accounts/${acct.id}/verify`);
    expect(v.json.ok).toBe(true);
    expect(fwCalls.at(-1)).toContain(`Token ${TOKEN}-new`);
    expect((await call('DELETE', `/api/accounts/${acct.id}`)).json.ok).toBe(true);
    const after = await call('GET', '/api/accounts');
    expect(after.json.accounts).toHaveLength(0);
    expect(after.json.default_account_id).toBeNull();
  });

  it('validates settings', async () => {
    const acct = await addAccount();
    expect((await call('PUT', '/api/settings', { audit_retention_days: 0 })).status).toBe(400);
    expect((await call('PUT', '/api/settings', { audit_retention_days: 400 })).status).toBe(400);
    const s = await call('PUT', '/api/settings', { audit_enabled: false, audit_retention_days: 30, default_account_id: null });
    expect(s.json).toEqual({ audit_enabled: false, audit_retention_days: 30, default_account_id: null });
    expect((await call('PUT', '/api/settings', { default_account_id: acct.id })).json.default_account_id).toBe(acct.id);
  });

  it('logs every dashboard change with names, never the token', async () => {
    const acct = await addAccount();
    await call('PATCH', `/api/accounts/${acct.id}`, { token: `${TOKEN}-new` });
    await call('PUT', '/api/settings', { audit_retention_days: 60 });
    const a = await call('GET', '/api/audit');
    expect(a.json.entries.map((e: any) => e.action)).toEqual(['settings.update', 'account.rotate_token', 'account.create']);
    expect(a.json.users.user_admin).toEqual({ name: 'Pat Admin', email: 'pat@example.com' });
    expect(JSON.stringify(a.json)).not.toContain(TOKEN);
    expect((await call('GET', `/api/audit?account=${acct.id}`)).json.entries).toHaveLength(2);
  });

  it('refuses writes from another origin, bad JSON and unknown routes', async () => {
    expect((await call('PUT', '/api/settings', { audit_enabled: true }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await call('PUT', '/api/settings', { audit_enabled: true }, { origin: SITE })).status).toBe(200);
    const bad = await worker.fetch(new Request(`${SITE}/api/settings`, { method: 'PUT', body: '{nope', headers: { authorization: 'Bearer x' } }), env, ctx);
    expect(bad.status).toBe(400);
    expect((await call('GET', '/api/nope')).status).toBe(404);
    expect((await call('GET', '/api/accounts/acc_000000000000000000000000')).status).toBe(404);
  });
});

describe('audit paging', () => {
  it('pages through rows logged in the same millisecond without gaps or repeats', async () => {
    const db = (env.DB as any).raw;
    const t = Date.now();
    for (let i = 0; i < 120; i++) {
      db.prepare(`INSERT INTO audit_log (id, tenant_id, user_id, actor, action, status, created_at) VALUES (?, 'org_a', 'user_admin', 'mcp', 'get_boxes', 'ok', ?)`).run(`aud_${String(i).padStart(4, '0')}`, t);
    }
    const ids = new Set<string>();
    let before: number | null = null;
    for (let page = 0; page < 5; page++) {
      const r = await call('GET', `/api/audit${before ? `?before=${before}` : ''}`);
      for (const e of r.json.entries) ids.add(e.id);
      expect(r.json.entries.every((e: any) => !('seq' in e))).toBe(true);
      before = r.json.next_before;
      if (!before) break;
    }
    expect(ids.size).toBe(120);
  });
});
