/** /mcp without sign-in: the client's own Firewalla MSP token in headers, used for one request, never stored. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { fakeD1 } from './d1';

vi.mock('../src/clerk', async (orig) => {
  const real = await orig<typeof import('../src/clerk')>();
  return {
    ...real,
    verifyOAuth: async () => null,
    memberships: async () => {
      throw new Error('token-header mode must not look up memberships');
    },
  };
});
const { default: worker } = await import('../src/index');

const SITE = 'http://localhost:8787';
const TOKEN = 'fw-header-token-abcdefghijklmnop';
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext;
let env: Env;
let calls: { url: string; auth: string | null; method: string }[];

beforeEach(() => {
  env = {
    DB: fakeD1(),
    SITE_ENV: 'development',
    SITE_URL: SITE,
    CLERK_PUBLISHABLE_KEY: 'pk_test_ZW1pbmVudC1tYWdwaWUtNDIyOC5jbGVyay5hY2NvdW50cy5kZXYk',
    CLERK_AUTHORIZED_PARTIES: SITE,
    CLERK_SECRET_KEY: 'sk_test_x',
    MASTER_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'),
  };
  calls = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    calls.push({ url: req.url, auth: req.headers.get('authorization'), method: req.method });
    if (new URL(req.url).pathname === '/v2/boxes') return Response.json([{ gid: 'aaaaaaaa-1111-2222-3333-444444444444', name: 'Office', online: true }]);
    return Response.json({ count: 0, results: [], next_cursor: null });
  });
});
afterEach(() => vi.unstubAllGlobals());

async function rpc(method: string, params: unknown, headers: Record<string, string>) {
  const res = await worker.fetch(
    new Request(`${SITE}/mcp`, {
      method: 'POST',
      headers: { host: 'localhost:8787', 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }),
    env,
    ctx,
  );
  return { status: res.status, body: (await res.json()) as any };
}

const H = { 'x-firewalla-msp-token': TOKEN, 'x-firewalla-msp-domain': 'https://Acme.firewalla.net/' };
const raw = () => (env.DB as unknown as { raw: import('node:sqlite').DatabaseSync }).raw;

describe('token-header mode', () => {
  it('skips sign-in and calls Firewalla with the header token', async () => {
    const r = await rpc('tools/call', { name: 'get_boxes', arguments: {} }, H);
    expect(r.status).toBe(200);
    expect(r.body.result.isError).toBeFalsy();
    const fw = calls.filter((c) => c.url.startsWith('https://acme.firewalla.net/'));
    expect(fw.length).toBeGreaterThan(0);
    expect(fw[0].auth).toBe(`Token ${TOKEN}`);
  });

  it('stores nothing: no account row, no audit entry', async () => {
    await rpc('tools/call', { name: 'get_boxes', arguments: {} }, H);
    expect(raw().prepare('SELECT COUNT(*) AS n FROM audit_log').get()).toEqual({ n: 0 });
    expect(raw().prepare('SELECT COUNT(*) AS n FROM msp_accounts').get()).toEqual({ n: 0 });
    const dump = JSON.stringify(raw().prepare("SELECT * FROM sqlite_master").all());
    expect(dump).not.toContain(TOKEN);
  });

  it('lists read tools only, unless X-Firewalla-Write-Tools: true', async () => {
    const ro = await rpc('tools/list', {}, H);
    const names = ro.body.result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain('get_active_alarms');
    expect(names).not.toContain('create_rule');
    const denied = await rpc('tools/call', { name: 'delete_rule', arguments: { rule_id: 'x' } }, H);
    expect(denied.body.result.isError).toBe(true);
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    const rw = await rpc('tools/list', {}, { ...H, 'x-firewalla-write-tools': 'true' });
    expect(rw.body.result.tools.map((t: { name: string }) => t.name)).toContain('create_rule');
  });

  it('refuses a missing or non-Firewalla domain and a malformed token, without calling out', async () => {
    expect((await rpc('tools/list', {}, { 'x-firewalla-msp-token': TOKEN })).status).toBe(400);
    const evil = await rpc('tools/call', { name: 'get_boxes', arguments: {} }, { ...H, 'x-firewalla-msp-domain': 'evil.example.com' });
    expect(evil.status).toBe(400);
    expect((await rpc('tools/list', {}, { ...H, 'x-firewalla-msp-token': 'short' })).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('can be turned off, and without the header sign-in is still required', async () => {
    env.MCP_TOKEN_HEADER = 'off';
    expect((await rpc('tools/list', {}, H)).status).toBe(403);
    delete env.MCP_TOKEN_HEADER;
    expect((await rpc('tools/list', {}, {})).status).toBe(401);
  });
});
