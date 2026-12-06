/**
 * Smoke test in workerd (not deployed): the upstream server, the axios fetch adapter, the vault and the stateless
 * Streamable HTTP transport, end to end, with Firewalla's API stubbed. Run: npm run test:workerd
 */
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Env } from '../../src/env';
import { resolveAccount, serverFor } from '../../src/mcp/server';
import { createAccount, listAccountsFor } from '../../src/store';

const realFetch = globalThis.fetch;
const seen: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = new Request(input, init);
  if (new URL(req.url).hostname.endsWith('.firewalla.net')) {
    seen.push(`${req.method} ${new URL(req.url).pathname} auth=${req.headers.get('authorization') === 'Token smoke-token-1234567890' ? 'ok' : 'WRONG'}`);
    return Response.json([{ gid: 'aaaaaaaa-1111-2222-3333-444444444444', name: 'Smoke Box', model: 'purple', online: true }]);
  }
  return realFetch(input, init);
}) as typeof fetch;

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    await env.DB.prepare('DELETE FROM msp_accounts').run();
    await createAccount(env, {
      tenantId: 'org_smoke', userId: 'user_smoke', name: 'Smoke', mspDomain: 'smoke.firewalla.net', token: 'smoke-token-1234567890',
      boxId: null, defaultBoxId: null, writeEnabled: false, verifiedAt: null,
    });
    const memberships = [{ tenantId: 'org_smoke', role: 'org:member', name: 'Smoke', personal: false }];
    const identity = { userId: 'user_smoke', orgId: 'org_smoke', clientId: 'smoke', scopes: [], token: 't' };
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
