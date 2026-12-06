/**
 * Smoke test in workerd (not deployed): the upstream server, the axios fetch adapter, the vault, the audit hooks and
 * the stateless Streamable HTTP transport, with the Firewalla MSP API replaced by a small fake.
 *
 *   npm run test:workerd          then:
 *   curl -s localhost:8788/all    every tool, read and write, through the hosted layer; JSON summary
 *   curl -s localhost:8788 -d '<JSON-RPC>' -H 'content-type: application/json' -H 'accept: application/json, text/event-stream'
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Env } from '../../src/env';
import { resolveAccount, serverFor } from '../../src/mcp/server';
import { createAccount, listAccountsFor } from '../../src/store';

const GID = 'aaaaaaaa-1111-2222-3333-444444444444';
const MAC = 'AA:BB:CC:DD:EE:01';
const TOKEN = 'smoke-token-1234567890';
const now = () => Math.floor(Date.now() / 1000);

const device = { id: MAC, gid: GID, name: 'Laptop', ip: '192.168.1.20', mac: MAC, macVendor: 'Apple', online: true, lastSeen: now(), network: { id: 'n1', name: 'LAN' }, group: { id: 'g1', name: 'Home' }, totalDownload: 1000, totalUpload: 200 };
const alarm = { aid: 1, gid: GID, type: 1, ts: now(), status: 1, message: 'Suspicious activity', direction: 'inbound', protocol: 'tcp', device: { id: MAC, ip: '192.168.1.20', name: 'Laptop' }, remote: { ip: '203.0.113.5', country: 'US', region: 'US' } };
const flow = { ts: now(), gid: GID, protocol: 'tcp', direction: 'outbound', block: false, download: 5000, upload: 700, total: 5700, count: 3, duration: 12, device: { id: MAC, ip: '192.168.1.20', name: 'Laptop' }, source: { ip: '192.168.1.20' }, destination: { ip: '93.184.216.34', name: 'example.com', port: 443 }, region: 'US', category: 'av' };
const rule = { id: 'r1', action: 'block', target: { type: 'domain', value: 'example.com' }, direction: 'bidirection', gid: GID, scope: { type: 'device', value: MAC }, status: 'active', ts: now() - 3600, updateTs: now(), hit: { count: 3, lastHitTs: now() } };
const tlist = { id: 'tl1', name: 'Ads', owner: 'global', targets: ['example.com'], category: 'ad', notes: '', lastUpdated: now() };
const page = (r: unknown[]) => ({ count: r.length, results: r, next_cursor: null });

/** The fake MSP API: plausible shapes for each endpoint the upstream client calls. */
function fakeFirewalla(req: Request): Response {
  const u = new URL(req.url);
  const p = u.pathname.replace(/\/+$/, '');
  const m = req.method;
  if (p === '/v2/boxes') return Response.json([{ gid: GID, name: 'Smoke Box', model: 'gold', online: true, version: '1.980', mode: 'router', license: 'x', publicIP: '198.51.100.7', location: 'Gainesville', deviceCount: 1, ruleCount: 1, alarmCount: 1 }]);
  if (p === '/v2/devices') return Response.json([device]);
  if (p.startsWith('/v2/boxes/') && p.includes('/devices/')) return Response.json({ ...device, name: 'Renamed' });
  if (p.endsWith('/wifi/access-points')) return Response.json([{ id: MAC, name: 'AP Office', model: 'AP7', online: true }]);
  if (p.endsWith('/channels')) return Response.json({ '2.4G': { channel: 6 }, '5G': { channel: 36, dfs: 'clear' } });
  if (p.endsWith('/wifi/networks')) return Response.json([{ ssid: 'Office', encryption: 'WPA3', bands: ['2.4G', '5G'] }]);
  if (p.endsWith('/wifi/settings')) return Response.json({ autoSteering: true, version: '1.0' });
  if (p === '/v2/alarms') return Response.json(page([alarm]));
  if (p.startsWith('/v2/alarms/')) return m === 'GET' ? Response.json(alarm) : Response.json({ ok: true });
  if (p === '/v2/flows') return Response.json(page([flow]));
  if (p === '/v2/rules') return m === 'POST' ? Response.json({ ...rule, id: 'r2' }) : Response.json(page([rule, { ...rule, id: 'r3', status: 'paused' }]));
  if (p.startsWith('/v2/rules/')) return Response.json(m === 'DELETE' ? {} : { ...rule, status: p.endsWith('/pause') ? 'paused' : 'active' });
  if (p === '/v2/target-lists') return m === 'POST' ? Response.json({ ...tlist, id: 'tl2' }) : Response.json([tlist]);
  if (p.startsWith('/v2/target-lists/')) return Response.json(m === 'DELETE' ? {} : tlist);
  if (p.startsWith('/v2/trends/')) return Response.json([0, 1, 2, 3].map((i) => ({ ts: now() - i * 3600, value: 5 + i })));
  if (p === '/v2/stats/simple') return Response.json({ onlineBoxes: 1, offlineBoxes: 0, alarms: 1, rules: 1 });
  if (p.startsWith('/v2/stats/')) return Response.json([{ meta: { gid: GID, name: 'Smoke Box', code: 'US' }, value: 5 }]);
  return Response.json({ error: 'not in fake' }, { status: 404 });
}

const realFetch = globalThis.fetch;
const seen: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = new Request(input, init);
  if (new URL(req.url).hostname.endsWith('.firewalla.net')) {
    seen.push(`${req.method} ${new URL(req.url).pathname} auth=${req.headers.get('authorization') === `Token ${TOKEN}` ? 'ok' : 'WRONG'}`);
    return fakeFirewalla(req);
  }
  return realFetch(input, init);
}) as typeof fetch;

/** Arguments for each tool: the required ones, plus a few that make the call meaningful. */
const ARGS: Record<string, Record<string, unknown>> = {
  get_specific_alarm: { alarm_id: '1', gid: GID },
  delete_alarm: { alarm_id: '1', gid: GID },
  archive_alarm: { alarm_id: '1', gid: GID },
  mute_alarm: { alarm_id: '1', gid: GID, target_type: 'domain', target_value: 'example.com', scope_type: 'all' },
  get_device_status: { limit: 10 },
  get_network_rules: { limit: 10 },
  pause_rule: { rule_id: 'r1', box: GID },
  resume_rule: { rule_id: 'r3', box: GID },
  get_target_lists: { limit: 10 },
  get_specific_target_list: { id: 'tl1' },
  create_rule: { action: 'block', target_type: 'domain', target_value: 'example.com', box: GID },
  delete_rule: { rule_id: 'r1', box: GID },
  rename_device: { device_id: MAC, name: 'Renamed', box: GID },
  create_target_list: { name: 'Test list', owner: 'global', targets: ['example.com'] },
  update_target_list: { id: 'tl1', name: 'Ads 2' },
  delete_target_list: { id: 'tl1' },
  search_flows: { query: 'protocol:tcp', limit: 10 },
  search_alarms: { query: 'type:1', limit: 10 },
  search_rules: { query: 'action:block', limit: 10 },
  get_bandwidth_usage: { period: '24h', limit: 10 },
  search_devices: { query: 'online:true', limit: 10 },
  search_target_lists: { query: 'category:ad', limit: 10 },
  get_access_point_channels: { ap_id: MAC },
};

async function seed(env: Env, writeEnabled: boolean) {
  await env.DB.prepare('DELETE FROM msp_accounts').run();
  await createAccount(env, {
    tenantId: 'org_smoke', userId: 'user_smoke', name: 'Smoke', mspDomain: 'smoke.firewalla.net', token: TOKEN,
    boxId: null, defaultBoxId: null, writeEnabled, verifiedAt: null,
  });
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const identity = { userId: 'user_smoke', orgId: 'org_smoke', clientId: 'smoke', scopes: [], token: 't' };
    const url = new URL(req.url);

    if (url.pathname === '/all') {
      await seed(env, true);
      const memberships = [{ tenantId: 'org_smoke', role: 'org:admin', name: 'Smoke', personal: false }];
      const accounts = await listAccountsFor(env, ['org_smoke']);
      const base = { env, identity, memberships, accounts };
      const resolution = await resolveAccount(base, undefined);
      const waits: Promise<unknown>[] = [];
      const server = await serverFor({ ...base, requestId: 'smoke', waitUntil: (p) => waits.push(p) }, resolution);
      const [a, b] = InMemoryTransport.createLinkedPair();
      await server.connect(a);
      const client = new Client({ name: 'smoke', version: '1' });
      await client.connect(b);
      const { tools } = await client.listTools();
      const results: Record<string, { ok: boolean; msp: string[]; note?: string }> = {};
      for (const t of tools) {
        seen.length = 0;
        try {
          const r = await client.callTool({ name: t.name, arguments: ARGS[t.name] ?? {} });
          const text = (r.content as Array<{ text?: string }>)?.[0]?.text ?? '';
          results[t.name] = { ok: !r.isError, msp: [...seen], ...(r.isError ? { note: text.slice(0, 220) } : {}) };
        } catch (e) {
          results[t.name] = { ok: false, msp: [...seen], note: `threw: ${e instanceof Error ? e.message : String(e)}`.slice(0, 220) };
        }
      }
      await Promise.all(waits);
      const audit = await env.DB.prepare("SELECT COUNT(*) AS n, SUM(status = 'ok') AS ok FROM audit_log WHERE request_id = 'smoke'").first();
      await env.DB.prepare("DELETE FROM audit_log WHERE request_id = 'smoke'").run();
      return Response.json({ tools: tools.length, passed: Object.values(results).filter((r) => r.ok).length, audit, results });
    }

    await seed(env, false);
    const memberships = [{ tenantId: 'org_smoke', role: 'org:member', name: 'Smoke', personal: false }];
    const accounts = await listAccountsFor(env, ['org_smoke']);
    const body = (await req.clone().json()) as { params?: { arguments?: { account?: string } } };
    const base = { env, identity, memberships, accounts };
    const resolution = await resolveAccount(base, body.params?.arguments?.account);
    const server = await serverFor({ ...base, requestId: null, waitUntil: (p) => ctx.waitUntil(p) }, resolution);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    const res = await transport.handleRequest(req, { parsedBody: body });
    const out = await res.text();
    return Response.json({ status: res.status, body: JSON.parse(out), firewalla: seen.splice(0) });
  },
};
