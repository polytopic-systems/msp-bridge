/**
 * Dashboard API. Every route acts on the Clerk session's active organization (or the user, with none active).
 * Org members can read; only org admins (and the owner of a personal workspace) change MSP accounts or settings.
 *
 *   GET    /api/config                        public: publishable key, MCP URL
 *   GET    /api/me                            who, which org, role
 *   GET    /api/accounts                      MSP accounts (never the token; its last 4 only)
 *   POST   /api/accounts/test                 admin: check domain + token, list boxes (nothing saved)
 *   POST   /api/accounts                      admin: add (token checked against Firewalla first, then sealed)
 *   PATCH  /api/accounts/:id                  admin: rename, rotate token, box scope, write tools
 *   POST   /api/accounts/:id/verify           admin: check the saved token still works
 *   DELETE /api/accounts/:id                  admin
 *   GET    /api/settings  PUT /api/settings   audit log on/off, retention, default account (PUT: admin)
 *   GET    /api/audit?before=&account=        audit log, newest first
 */
import { clerk, isAdminRole, resourceUrl, verifySession, type Session } from '../clerk';
import type { Env } from '../env';
import { ApiError, json, readJson } from '../http';
import { testCredentials } from '../mcp/firewalla';
import {
  createAccount,
  deleteAccount,
  getAccount,
  getTenant,
  listAccounts,
  normalizeBox,
  normalizeMspDomain,
  normalizeName,
  normalizeToken,
  publicAccount,
  putTenant,
  readAudit,
  revealToken,
  updateAccount,
  writeAudit,
} from '../store';

type Who = Session & { tenantId: string; role: string; admin: boolean };

function who(s: Session): Who {
  const tenantId = s.orgId ?? s.userId;
  const role = s.orgId ? (s.orgRole ?? 'org:member') : 'owner';
  return { ...s, tenantId, role, admin: isAdminRole(role) };
}

function requireAdmin(w: Who) {
  if (!w.admin) throw new ApiError('forbidden', 'Only organization admins can change MSP accounts and settings.');
}

const flag = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);

export async function handleApi(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname.replace(/\/+$/, '');
  const m = req.method;

  if (path === '/api/config' && m === 'GET') {
    return json({ clerk_publishable_key: env.CLERK_PUBLISHABLE_KEY, mcp_url: resourceUrl(env), site_env: env.SITE_ENV });
  }

  if (env.RL_API) {
    const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
    if (!(await env.RL_API.limit({ key: ip })).success) throw new ApiError('rate_limited', 'Too many requests. Try again in a minute.');
  }
  // Writes must come from our own pages (the token is a Bearer header, but belt and braces).
  if (m !== 'GET') {
    const o = req.headers.get('origin');
    if (o && o !== new URL(env.SITE_URL).origin && !(env.SITE_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o))) {
      throw new ApiError('forbidden', 'Cross-origin request refused.');
    }
  }

  const w = who(await verifySession(req, env));
  const audit = (action: string, accountId: string | null, args?: unknown, status: 'ok' | 'error' = 'ok', error?: string) =>
    writeAudit(env, { tenantId: w.tenantId, accountId, userId: w.userId, actor: 'dashboard', action, args, status, error, requestId: req.headers.get('cf-ray') });

  if (path === '/api/me' && m === 'GET') {
    return json({ user_id: w.userId, tenant_id: w.tenantId, personal: !w.orgId, role: w.role, admin: w.admin, mcp_url: resourceUrl(env) });
  }

  if (path === '/api/accounts' && m === 'GET') {
    const [rows, t] = await Promise.all([listAccounts(env, w.tenantId), getTenant(env, w.tenantId)]);
    return json({ accounts: rows.map(publicAccount), default_account_id: t.default_account_id });
  }

  if (path === '/api/accounts/test' && m === 'POST') {
    requireAdmin(w);
    const b = await readJson(req);
    const boxes = await testCredentials(normalizeMspDomain(b.msp_domain), normalizeToken(b.token));
    return json({ ok: true, boxes });
  }

  if (path === '/api/accounts' && m === 'POST') {
    requireAdmin(w);
    const b = await readJson(req);
    const name = normalizeName(b.name);
    const mspDomain = normalizeMspDomain(b.msp_domain);
    const token = normalizeToken(b.token);
    const boxId = normalizeBox(b.box_id, 'Box scope');
    const defaultBoxId = normalizeBox(b.default_box_id, 'Default box');
    const boxes = await testCredentials(mspDomain, token);
    if (boxId && !boxes.some((x) => x.gid === boxId)) throw new ApiError('bad_request', 'That box is not on this MSP account.');
    const row = await createAccount(env, {
      tenantId: w.tenantId,
      userId: w.userId,
      name,
      mspDomain,
      token,
      boxId,
      defaultBoxId,
      writeEnabled: flag(b.write_enabled) ?? false,
      verifiedAt: Date.now(),
    });
    const t = await getTenant(env, w.tenantId);
    if (!t.default_account_id) await putTenant(env, w.tenantId, { ...t, default_account_id: row.id });
    await audit('account.create', row.id, { name, msp_domain: mspDomain, box_id: boxId, write_enabled: row.write_enabled === 1 });
    return json({ account: publicAccount(row), boxes }, 201);
  }

  const am = /^\/api\/accounts\/(acc_[a-f0-9]{24})(\/verify)?$/.exec(path);
  if (am) {
    const row = await getAccount(env, w.tenantId, am[1]);
    if (am[2] && m === 'POST') {
      requireAdmin(w);
      try {
        const boxes = await testCredentials(row.msp_domain, await revealToken(env, row));
        const updated = await updateAccount(env, row, { verifiedAt: Date.now() });
        await audit('account.verify', row.id);
        return json({ ok: true, account: publicAccount(updated), boxes });
      } catch (e) {
        await audit('account.verify', row.id, undefined, 'error', e instanceof Error ? e.message : 'failed');
        throw e;
      }
    }
    if (!am[2] && m === 'PATCH') {
      requireAdmin(w);
      const b = await readJson(req);
      const patch: Parameters<typeof updateAccount>[2] = {};
      if (b.name !== undefined) patch.name = normalizeName(b.name);
      if (b.msp_domain !== undefined) patch.mspDomain = normalizeMspDomain(b.msp_domain);
      if (b.token !== undefined && b.token !== '') patch.token = normalizeToken(b.token);
      if (b.box_id !== undefined) patch.boxId = normalizeBox(b.box_id, 'Box scope');
      if (b.default_box_id !== undefined) patch.defaultBoxId = normalizeBox(b.default_box_id, 'Default box');
      if (flag(b.write_enabled) !== undefined) patch.writeEnabled = flag(b.write_enabled);
      // A new domain or token is checked against Firewalla before it replaces the old one.
      if (patch.token !== undefined || patch.mspDomain !== undefined) {
        const token = patch.token ?? (await revealToken(env, row));
        const boxes = await testCredentials(patch.mspDomain ?? row.msp_domain, token);
        const scope = patch.boxId !== undefined ? patch.boxId : row.box_id;
        if (scope && !boxes.some((x) => x.gid === scope)) throw new ApiError('bad_request', 'That box is not on this MSP account.');
        patch.verifiedAt = Date.now();
      }
      const updated = await updateAccount(env, row, patch);
      const { token: _t, ...logged } = patch;
      await audit(patch.token ? 'account.rotate_token' : 'account.update', row.id, { ...logged, token_changed: patch.token !== undefined });
      return json({ account: publicAccount(updated) });
    }
    if (!am[2] && m === 'DELETE') {
      requireAdmin(w);
      await deleteAccount(env, row);
      await audit('account.delete', row.id, { name: row.name, msp_domain: row.msp_domain });
      return json({ ok: true });
    }
  }

  if (path === '/api/settings') {
    if (m === 'GET') return json(await getTenant(env, w.tenantId));
    if (m === 'PUT') {
      requireAdmin(w);
      const b = await readJson(req);
      const cur = await getTenant(env, w.tenantId);
      const days = b.audit_retention_days === undefined ? cur.audit_retention_days : Number(b.audit_retention_days);
      if (!Number.isInteger(days) || days < 1 || days > 365) throw new ApiError('bad_request', 'Retention must be 1 to 365 days.');
      let dflt = cur.default_account_id;
      if (b.default_account_id !== undefined) {
        dflt = b.default_account_id === null ? null : (await getAccount(env, w.tenantId, String(b.default_account_id))).id;
      }
      const next = { audit_enabled: flag(b.audit_enabled) ?? cur.audit_enabled, audit_retention_days: days, default_account_id: dflt };
      await putTenant(env, w.tenantId, next);
      await audit('settings.update', null, next);
      return json(next);
    }
  }

  if (path === '/api/audit' && m === 'GET') {
    const before = Number(url.searchParams.get('before')) || undefined;
    const account = url.searchParams.get('account') || undefined;
    const rows = await readAudit(env, w.tenantId, { before, accountId: account, limit: 50 });
    const users = await userNames(env, [...new Set(rows.map((r) => r.user_id))]);
    return json({
      users,
      entries: rows.map(({ seq: _seq, ...r }) => ({
        ...r,
        args: r.args ? safeParse(r.args) : null,
        msp_requests: r.msp_requests ? safeParse(r.msp_requests) : [],
      })),
      next_before: rows.length === 50 ? rows[rows.length - 1].seq : null,
    });
  }

  throw new ApiError('not_found', 'No such API route.');
}

/** Display names and emails for audit rows; ids alone when Clerk can't be reached. */
async function userNames(env: Env, ids: string[]): Promise<Record<string, { name: string | null; email: string | null }>> {
  if (!ids.length) return {};
  try {
    const res = await clerk(env).users.getUserList({ userId: ids, limit: ids.length });
    return Object.fromEntries(
      res.data.map((u) => [
        u.id,
        {
          name: [u.firstName, u.lastName].filter(Boolean).join(' ') || null,
          email: u.emailAddresses.find((e) => e.id === u.primaryEmailAddressId)?.emailAddress ?? null,
        },
      ]),
    );
  } catch {
    return {};
  }
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}
