/**
 * The hosted MCP server for one request. Stateless: the account a call acts on is resolved from the JSON-RPC body
 * before the server is built, so each request gets the upstream server (all 28 read tools, plus the 11 write tools
 * where allowed) bound to that account's client.
 *
 * Added on top of upstream:
 *   - every tool takes an optional `account` (an MSP account id or slug from list_msp_accounts);
 *   - list_msp_accounts: the MSP accounts the signed-in user can use, across their organizations;
 *   - write tools only for accounts an org admin enabled them on, and only for org admins;
 *   - every tools/call goes to the audit log with the MSP API requests it made.
 */
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { createServerForClient } from '../../vendor/firewalla-mcp-server/src/server.js';
import { isWriteTool } from '../../vendor/firewalla-mcp-server/src/config/write-tools.js';
import type { OAuthIdentity, Membership } from '../clerk';
import { isAdminRole } from '../clerk';
import type { Env } from '../env';
import { getTenant, writeAudit, type AccountRow, type MspRequest } from '../store';
import { auditContext, clientFor, directClient, placeholderClient } from './firewalla';

export const EXTRA_TOOLS = ['list_msp_accounts'] as const;

export type Resolution =
  | { ok: true; account: AccountRow; membership: Membership }
  | { ok: false; reason: string };

type Ctx = {
  env: Env;
  identity: OAuthIdentity;
  memberships: Membership[];
  accounts: AccountRow[];
  requestId: string | null;
  waitUntil: (p: Promise<unknown>) => void;
  /** Token-header mode: the MSP token came in this request's headers. Nothing is stored or audited. */
  direct?: { token: string };
};

/** Which tenant a call without an explicit account means: the org picked at OAuth consent, else personal. */
function preferredTenant(ctx: Pick<Ctx, 'identity' | 'memberships'>): Membership | undefined {
  return (
    ctx.memberships.find((m) => m.tenantId === ctx.identity.orgId) ??
    ctx.memberships.find((m) => m.personal)
  );
}

export async function resolveAccount(
  ctx: Pick<Ctx, 'env' | 'identity' | 'memberships' | 'accounts'>,
  requested: unknown,
): Promise<Resolution> {
  const byTenant = new Map(ctx.memberships.map((m) => [m.tenantId, m]));
  const usable = ctx.accounts.filter((a) => byTenant.has(a.tenant_id));
  const pick = (a: AccountRow): Resolution => ({ ok: true, account: a, membership: byTenant.get(a.tenant_id)! });
  const pref = preferredTenant(ctx);

  if (typeof requested === 'string' && requested.trim()) {
    const want = requested.trim();
    const byId = usable.find((a) => a.id === want);
    if (byId) return pick(byId);
    const inPref = usable.find((a) => a.slug === want && a.tenant_id === pref?.tenantId);
    if (inPref) return pick(inPref);
    const bySlug = usable.filter((a) => a.slug === want);
    if (bySlug.length === 1) return pick(bySlug[0]);
    if (bySlug.length > 1) return { ok: false, reason: `More than one organization has an account "${want}". Use its id from list_msp_accounts.` };
    return { ok: false, reason: `No MSP account "${want}" that you can use. Call list_msp_accounts to see them.` };
  }

  if (pref) {
    const inTenant = usable.filter((a) => a.tenant_id === pref.tenantId);
    const dflt = (await getTenant(ctx.env, pref.tenantId)).default_account_id;
    const d = inTenant.find((a) => a.id === dflt);
    if (d) return pick(d);
    if (inTenant.length === 1) return pick(inTenant[0]);
  }
  if (usable.length === 1) return pick(usable[0]);
  if (!usable.length) return { ok: false, reason: 'No Firewalla MSP account is connected yet. An org admin can add one on the MSP Bridge dashboard.' };
  return { ok: false, reason: 'Several MSP accounts are available. Pass `account` (see list_msp_accounts), or set a default on the dashboard.' };
}

const ACCOUNT_PROP = {
  type: 'string',
  description:
    'MSP Bridge: which Firewalla MSP account to use, by id or slug (see list_msp_accounts). Defaults to your organization\'s default account.',
};

function canWrite(r: Resolution): boolean {
  return r.ok && r.account.write_enabled === 1 && isAdminRole(r.membership.role);
}

function buildServer(client: Parameters<typeof createServerForClient>[0], writeTools: boolean): Server {
  // Upstream decides which tools exist from this env var while it registers them (synchronously), so it's set only
  // for the duration of the build and never leaks into another request.
  const prev = process.env.FIREWALLA_ENABLE_WRITE_TOOLS;
  process.env.FIREWALLA_ENABLE_WRITE_TOOLS = writeTools ? 'true' : 'false';
  try {
    return createServerForClient(client);
  } finally {
    if (prev === undefined) delete process.env.FIREWALLA_ENABLE_WRITE_TOOLS;
    else process.env.FIREWALLA_ENABLE_WRITE_TOOLS = prev;
  }
}

type Handler = (req: unknown, extra: unknown) => Promise<unknown>;

function handlerOf(server: Server, method: string): Handler {
  const h = (server as unknown as { _requestHandlers: Map<string, Handler> })._requestHandlers.get(method);
  if (!h) throw new Error(`upstream server has no ${method} handler`);
  return h;
}

/**
 * Upstream's descriptions and messages name its env vars; here each of those is a per-account setting on the
 * dashboard, so the wording says that instead.
 */
const HOSTED_WORDING: Array<[RegExp, string]> = [
  [/FIREWALLA_ENABLE_WRITE_TOOLS\s*=\s*true/g, 'write tools turned on for the account in MSP Bridge'],
  [/FIREWALLA_ENABLE_WRITE_TOOLS/g, 'the account\'s write tools setting in MSP Bridge'],
  [/FIREWALLA_DEFAULT_BOX_ID/g, 'the account\'s default box'],
  [/FIREWALLA_BOX_ID/g, 'the account\'s box scope'],
  [/FIREWALLA_MSP_ID/g, 'the account\'s MSP domain'],
  [/FIREWALLA_MSP_TOKEN/g, 'the account\'s MSP API token'],
];
export function hostedWording(s: string): string {
  return HOSTED_WORDING.reduce((acc, [re, to]) => acc.replace(re, to), s);
}

function rewordResult<T>(result: T): T {
  const r = result as { content?: Array<{ type?: string; text?: string }> };
  if (!Array.isArray(r?.content)) return result;
  return { ...r, content: r.content.map((c) => (c?.type === 'text' && typeof c.text === 'string' ? { ...c, text: hostedWording(c.text) } : c)) } as T;
}

const text = (t: string, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });

/**
 * Builds the server for one request. `resolution` is the account this request's tools/call (or the default) maps to.
 */
export async function serverFor(ctx: Ctx, resolution: Resolution): Promise<Server> {
  const client = !resolution.ok
    ? placeholderClient()
    : ctx.direct
      ? directClient(resolution.account, ctx.direct.token)
      : await clientFor(ctx.env, resolution.account);
  const server = buildServer(client, canWrite(resolution));
  // Clients show this name; upstream's instructions are kept, in hosted wording.
  const internals = server as unknown as { _serverInfo: { name: string; version: string; title?: string }; _instructions?: string };
  internals._serverInfo = { ...internals._serverInfo, name: 'msp-bridge', title: 'MSP Bridge (Firewalla MSP)' };
  if (internals._instructions) {
    internals._instructions = ctx.direct
      ? `${hostedWording(internals._instructions)}\n\nMSP Bridge: this connection uses one Firewalla MSP account, given by the client's token headers; the \`account\` argument is ignored.`
      : `${hostedWording(internals._instructions)}\n\nMSP Bridge: this server can reach several Firewalla MSP accounts. Call list_msp_accounts to see them, and pass \`account\` (id or slug) to any tool to pick one; without it, the organization's default account is used.`;
  }
  const listTools = handlerOf(server, 'tools/list');
  const callTool = handlerOf(server, 'tools/call');

  server.setRequestHandler(ListToolsRequestSchema, async (req, extra) => {
    const res = (await listTools(req, extra)) as { tools: Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }> };
    const reworded = JSON.parse(hostedWording(JSON.stringify(res.tools))) as typeof res.tools;
    const tools = reworded.map((t) => ({
      ...t,
      inputSchema: { ...t.inputSchema, properties: { ...(t.inputSchema.properties ?? {}), account: ACCOUNT_PROP } },
    }));
    tools.unshift({
      name: 'list_msp_accounts',
      description:
        'List the Firewalla MSP accounts you can use through MSP Bridge, across your organizations: id, slug, organization, MSP domain, box scope, whether write tools are on, and which one is the default. Pass an id or slug as `account` to any other tool.',
      annotations: { title: 'List MSP accounts', readOnlyHint: true, openWorldHint: false },
      inputSchema: { type: 'object', properties: {} },
    } as never);
    return { ...res, tools };
  });

  server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
    const name = req.params.name;
    const args = { ...(req.params.arguments ?? {}) } as Record<string, unknown>;
    delete args.account;

    if (name === 'list_msp_accounts') {
      const byTenant = new Map(ctx.memberships.map((m) => [m.tenantId, m]));
      const rows = ctx.accounts.filter((a) => byTenant.has(a.tenant_id));
      const out = rows.map((a) => {
        const m = byTenant.get(a.tenant_id)!;
        return {
          id: a.id,
          slug: a.slug,
          name: a.name,
          organization: m.personal ? 'Personal' : (m.name ?? a.tenant_id),
          organization_id: a.tenant_id,
          msp_domain: a.msp_domain,
          box_scope: a.box_id,
          write_tools: a.write_enabled === 1 && isAdminRole(m.role),
          default: resolution.ok && resolution.account.id === a.id,
        };
      });
      return text(JSON.stringify({ accounts: out }, null, 2));
    }

    if (!resolution.ok) return text(resolution.reason, true);
    const account = resolution.account;
    if (isWriteTool(name) && !canWrite(resolution)) {
      void audit('denied', 'Write tools are off for this account, or you are not an org admin.', [], 0);
      return text(
        `${name} changes your Firewalla setup, and it is off here: an org admin has to turn on write tools for "${account.name}" on the MSP Bridge dashboard, and only org admins can use them.`,
        true,
      );
    }

    const requests: MspRequest[] = [];
    const started = Date.now();
    let result: unknown;
    try {
      result = await auditContext.run({ requests }, () =>
        callTool({ method: 'tools/call', params: { ...req.params, arguments: args } }, extra),
      );
    } catch (e) {
      void audit('error', e instanceof Error ? e.message : 'failed', requests, Date.now() - started);
      throw e;
    }
    result = rewordResult(result);
    const isError = !!(result as { isError?: boolean })?.isError;
    void audit(isError ? 'error' : 'ok', isError ? firstText(result) : null, requests, Date.now() - started);
    return result as never;

    function audit(status: 'ok' | 'error' | 'denied', error: string | null, reqs: MspRequest[], ms: number) {
      if (ctx.direct) return Promise.resolve(); // token-header mode keeps no record
      const p = writeAudit(ctx.env, {
        tenantId: account.tenant_id,
        accountId: account.id,
        userId: ctx.identity.userId,
        actor: 'mcp',
        clientId: ctx.identity.clientId,
        action: name,
        args,
        mspRequests: reqs,
        status,
        error,
        durationMs: ms,
        requestId: ctx.requestId,
      }).catch((e) => console.error('audit write failed', e instanceof Error ? e.message : 'unknown'));
      ctx.waitUntil(p);
      return p;
    }
  });

  return server;
}

function firstText(result: unknown): string | null {
  const c = (result as { content?: Array<{ type?: string; text?: string }> })?.content;
  const t = Array.isArray(c) ? c.find((x) => x?.type === 'text')?.text : undefined;
  return typeof t === 'string' ? t.slice(0, 300) : null;
}
