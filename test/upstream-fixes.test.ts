/** The vendored-server fixes from scripts/patch-vendor.lua, checked through the hosted MCP layer. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Env } from '../src/env';
import { resolveAccount, serverFor } from '../src/mcp/server';
import { createAccount, listAccountsFor } from '../src/store';
import { fakeD1 } from './d1';

const GID = 'aaaaaaaa-1111-2222-3333-444444444444';
const now = Math.floor(Date.now() / 1000);
let urls: URL[] = [];

const flow = (i: number, extra: Record<string, unknown> = {}) => ({
  ts: now - i * 5, gid: GID, protocol: 'tcp', direction: 'outbound', block: false, download: 1000 * (i + 1), upload: 100, total: 1000 * (i + 1) + 100,
  device: { id: `AA:BB:CC:DD:EE:0${i % 3}`, ip: `192.168.1.${i % 3}`, name: `Dev ${i % 3}` }, source: { ip: `192.168.1.${i % 3}` },
  destination: { ip: '93.184.216.34', name: 'example.com', port: 443 }, region: 'DE', ...extra,
});

async function connect() {
  const env: Env = {
    DB: fakeD1(), SITE_ENV: 'development', SITE_URL: 'http://localhost:8787', CLERK_PUBLISHABLE_KEY: 'pk_test_x',
    CLERK_AUTHORIZED_PARTIES: '', CLERK_SECRET_KEY: 'sk_test_x', MASTER_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'),
  };
  await createAccount(env, { tenantId: 'org_a', userId: 'u', name: 'A', mspDomain: 'acme.firewalla.net', token: 'tok-abcdefghijklmnopq', boxId: null, defaultBoxId: null, writeEnabled: false, verifiedAt: null });
  const memberships = [{ tenantId: 'org_a', role: 'org:member', name: 'A', personal: false }];
  const base = { env, identity: { userId: 'u', orgId: 'org_a', clientId: 'c', scopes: [], token: 't' }, memberships, accounts: await listAccountsFor(env, ['org_a']) };
  const server = await serverFor({ ...base, requestId: null, waitUntil: () => undefined }, await resolveAccount(base, undefined));
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 't', version: '1' });
  await client.connect(b);
  return client;
}

const data = (r: any) => JSON.parse(r.content[0].text);

beforeEach(() => {
  urls = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(new Request(input, init).url);
    urls.push(u);
    if (u.pathname === '/v2/boxes') return Response.json([{ gid: GID, name: 'Box', model: 'gold', online: true, deviceCount: 3, ruleCount: 140 }]);
    if (u.pathname === '/v2/flows') return Response.json({ count: 6, results: [0, 1, 2, 3, 4, 5].map((i) => flow(i, i === 5 ? { direction: 'inbound', region: 'CN' } : {})), next_cursor: null });
    return Response.json({ count: 0, results: [], next_cursor: null });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('vendored fixes', () => {
  it('get_bandwidth_usage asks for the largest flows of the whole period', async () => {
    const c = await connect();
    await c.callTool({ name: 'get_bandwidth_usage', arguments: { period: '24h', limit: 5 } });
    const q = urls.find((u) => u.pathname === '/v2/flows')!.searchParams;
    expect(q.get('sortBy')).toBe('total:desc');
    expect(q.get('query')).toMatch(/^ts:\d+-\d+/);
    expect(Number(q.get('limit'))).toBeGreaterThanOrEqual(250);
  });

  it('get_recent_flow_activity reports seconds when the span is short', async () => {
    const c = await connect();
    const d = data(await c.callTool({ name: 'get_recent_flow_activity', arguments: {} }));
    const body = d.data ?? d;
    expect(body.time_span_seconds).toBe(25);
    expect(body.data_period).toBe('Last 25 seconds');
  });

  it('get_boxes gives null, not 0, for a missing last_seen and names its data source', async () => {
    const c = await connect();
    const d = data(await c.callTool({ name: 'get_boxes', arguments: {} }));
    expect(d.data.boxes[0].last_seen).toBeNull();
    expect(d.meta.data_source).toBe('boxes');
  });

  it('search_flows fills the remote country from the flow region', async () => {
    const c = await connect();
    const d = data(await c.callTool({ name: 'search_flows', arguments: { query: 'protocol:tcp', limit: 10 } }));
    const flows = d.data?.flows ?? d.flows ?? d.data?.results ?? d.results;
    const out = flows.find((f: any) => f.direction === 'outbound');
    const inb = flows.find((f: any) => f.direction === 'inbound');
    expect(out.destination_country).toBe('DE');
    expect(inb.source_country).toBe('CN');
  });
});
