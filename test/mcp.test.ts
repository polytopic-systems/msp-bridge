import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Env } from '../src/env';
import type { Membership, OAuthIdentity } from '../src/clerk';
import { resolveAccount, serverFor } from '../src/mcp/server';
import { createAccount, listAccountsFor, putTenant } from '../src/store';
import { fakeD1 } from './d1';

const TOKEN = 'fw-test-token-abcdefghijklmnop';

function makeEnv(): Env {
  return {
    DB: fakeD1(),
    SITE_ENV: 'development',
    SITE_URL: 'http://localhost:8787',
    CLERK_PUBLISHABLE_KEY: 'pk_test_x',
    CLERK_AUTHORIZED_PARTIES: '',
    CLERK_SECRET_KEY: 'sk_test_x',
    MASTER_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'),
  };
}

const identity: OAuthIdentity = { userId: 'user_1', orgId: 'org_a', clientId: 'client_claude', scopes: [], token: 't' };

async function connect(env: Env, members: Membership[], requested?: string) {
  const accounts = await listAccountsFor(env, members.map((m) => m.tenantId));
  const base = { env, identity, memberships: members, accounts };
  const resolution = await resolveAccount(base, requested);
  const waits: Promise<unknown>[] = [];
  const server = await serverFor({ ...base, requestId: 'ray1', waitUntil: (p) => waits.push(p) }, resolution);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(b);
  return { client, resolution, flush: () => Promise.all(waits) };
}

describe('hosted MCP', () => {
  let env: Env;
  const calls: { url: string; auth: string | null }[] = [];

  beforeEach(async () => {
    env = makeEnv();
    calls.length = 0;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      calls.push({ url: req.url, auth: req.headers.get('authorization') });
      const u = new URL(req.url);
      if (u.pathname === '/v2/boxes') {
        return Response.json([{ gid: 'aaaaaaaa-1111-2222-3333-444444444444', name: 'Harbor Dental', model: 'gold', online: true }]);
      }
      return Response.json({ count: 0, results: [], next_cursor: null });
    });
    await createAccount(env, {
      tenantId: 'org_a',
      userId: 'user_1',
      name: 'Harbor Dental',
      mspDomain: 'acme.firewalla.net',
      token: TOKEN,
      boxId: null,
      defaultBoxId: null,
      writeEnabled: false,
      verifiedAt: Date.now(),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const member: Membership[] = [
    { tenantId: 'user_1', role: 'owner', name: 'Personal', personal: true },
    { tenantId: 'org_a', role: 'org:member', name: 'Acme MSP', personal: false },
  ];

  it('lists upstream tools with an account argument, plus list_msp_accounts, and no write tools', async () => {
    const { client } = await connect(env, member);
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toContain('list_msp_accounts');
    expect(names).toContain('get_active_alarms');
    expect(names).not.toContain('create_rule');
    expect(tools.find((t) => t.name === 'get_boxes')!.inputSchema.properties).toHaveProperty('account');
  });

  it('calls Firewalla with the decrypted token and audits the request', async () => {
    const { client, flush } = await connect(env, member);
    const res = await client.callTool({ name: 'get_boxes', arguments: { account: 'harbor-dental' } });
    expect(res.isError).toBeFalsy();
    const fw = calls.filter((c) => c.url.startsWith('https://acme.firewalla.net/'));
    expect(fw.length).toBeGreaterThan(0);
    expect(fw[0].auth).toBe(`Token ${TOKEN}`);
    await flush();
    const row = (env.DB as unknown as { raw: import('node:sqlite').DatabaseSync }).raw
      .prepare('SELECT * FROM audit_log')
      .get() as Record<string, string>;
    expect(row.action).toBe('get_boxes');
    expect(row.status).toBe('ok');
    expect(row.client_id).toBe('client_claude');
    expect(JSON.parse(row.msp_requests)[0]).toMatchObject({ method: 'GET', status: 200 });
    expect(row.args).not.toContain(TOKEN);
  });

  it('refuses write tools for members even when listed by name', async () => {
    const { client, flush } = await connect(env, member);
    const res = await client.callTool({ name: 'delete_rule', arguments: { rule_id: 'x' } });
    expect(res.isError).toBe(true);
    await flush();
    expect(calls.some((c) => c.url.includes('/rules'))).toBe(false);
  });

  it('offers write tools to admins once enabled on the account', async () => {
    env.DB.prepare('UPDATE msp_accounts SET write_enabled = 1').run();
    const admin: Membership[] = [{ tenantId: 'org_a', role: 'org:admin', name: 'Acme MSP', personal: false }];
    const { client } = await connect(env, admin);
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain('create_rule');
  });

  it('does not reach accounts of organizations the user is not in', async () => {
    const outsider: Membership[] = [{ tenantId: 'user_1', role: 'owner', name: 'Personal', personal: true }];
    const { client, resolution } = await connect(env, outsider, 'harbor-dental');
    expect(resolution.ok).toBe(false);
    const res = await client.callTool({ name: 'get_boxes', arguments: { account: 'harbor-dental' } });
    expect(res.isError).toBe(true);
    expect(calls.length).toBe(0);
  });

  it('uses the org default when several accounts exist', async () => {
    const second = await createAccount(env, {
      tenantId: 'org_a', userId: 'user_1', name: 'Lakeview', mspDomain: 'lake.firewalla.net', token: TOKEN + 'x',
      boxId: null, defaultBoxId: null, writeEnabled: false, verifiedAt: null,
    });
    const accounts = await listAccountsFor(env, ['org_a', 'user_1']);
    expect((await resolveAccount({ env, identity, memberships: member, accounts }, undefined)).ok).toBe(false);
    await putTenant(env, 'org_a', { audit_enabled: true, audit_retention_days: 90, default_account_id: second.id });
    const r = await resolveAccount({ env, identity, memberships: member, accounts }, undefined);
    expect(r.ok && r.account.id).toBe(second.id);
  });
});

describe('hosted wording', () => {
  it('names the server MSP Bridge and replaces env var names in tool text', async () => {
    const env = makeEnv();
    await createAccount(env, {
      tenantId: 'org_a', userId: 'user_1', name: 'Harbor', mspDomain: 'acme.firewalla.net', token: TOKEN,
      boxId: null, defaultBoxId: null, writeEnabled: false, verifiedAt: null,
    });
    const { client } = await connect(env, [{ tenantId: 'org_a', role: 'org:member', name: 'Acme', personal: false }]);
    expect(client.getServerVersion()?.name).toBe('msp-bridge');
    expect(client.getInstructions()).toContain('list_msp_accounts');
    const all = JSON.stringify((await client.listTools()).tools) + (client.getInstructions() ?? '');
    expect(all).not.toMatch(/FIREWALLA_[A-Z_]+/);
    expect(all).toContain("the account's box scope");
  });
});
