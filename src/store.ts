/** D1 access: MSP accounts, tenant settings and the audit log. */
import type { Env } from './env';
import { ApiError, newId } from './http';
import { open, seal, tokenContext } from './vault';

export type AccountRow = {
  id: string;
  tenant_id: string;
  name: string;
  slug: string;
  msp_domain: string;
  box_id: string | null;
  default_box_id: string | null;
  write_enabled: number;
  token_ct: string;
  token_hint: string;
  key_id: string;
  created_by: string;
  created_at: number;
  updated_at: number;
  verified_at: number | null;
};

export type PublicAccount = {
  id: string;
  name: string;
  slug: string;
  msp_domain: string;
  box_id: string | null;
  default_box_id: string | null;
  write_enabled: boolean;
  token_hint: string;
  created_at: number;
  updated_at: number;
  verified_at: number | null;
};

export const publicAccount = (r: AccountRow): PublicAccount => ({
  id: r.id,
  name: r.name,
  slug: r.slug,
  msp_domain: r.msp_domain,
  box_id: r.box_id,
  default_box_id: r.default_box_id,
  write_enabled: r.write_enabled === 1,
  token_hint: r.token_hint,
  created_at: r.created_at,
  updated_at: r.updated_at,
  verified_at: r.verified_at,
});

export async function listAccounts(env: Env, tenantId: string): Promise<AccountRow[]> {
  const { results } = await env.DB.prepare('SELECT * FROM msp_accounts WHERE tenant_id = ? ORDER BY name').bind(tenantId).all<AccountRow>();
  return results;
}

export async function listAccountsFor(env: Env, tenantIds: string[]): Promise<AccountRow[]> {
  if (!tenantIds.length) return [];
  const q = tenantIds.map(() => '?').join(',');
  const { results } = await env.DB.prepare(`SELECT * FROM msp_accounts WHERE tenant_id IN (${q}) ORDER BY tenant_id, name`)
    .bind(...tenantIds)
    .all<AccountRow>();
  return results;
}

export async function getAccount(env: Env, tenantId: string, id: string): Promise<AccountRow> {
  const row = await env.DB.prepare('SELECT * FROM msp_accounts WHERE tenant_id = ? AND id = ?').bind(tenantId, id).first<AccountRow>();
  if (!row) throw new ApiError('not_found', 'No such MSP account in this organization.');
  return row;
}

export async function revealToken(env: Env, row: AccountRow): Promise<string> {
  return open(env, row.token_ct, tokenContext(row.tenant_id, row.id));
}

// ---------------------------------------------------------------------------------------------------------------
// Validation

const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.firewalla\.net$/;
const GID_RE = /^[A-Za-z0-9-]{8,64}$/;

/** "https://Acme.firewalla.net/" → "acme.firewalla.net". Only *.firewalla.net, so a token is never sent elsewhere. */
export function normalizeMspDomain(input: unknown): string {
  if (typeof input !== 'string') throw new ApiError('bad_request', 'MSP domain is required.');
  const d = input.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!DOMAIN_RE.test(d)) throw new ApiError('bad_request', 'MSP domain must look like yourname.firewalla.net.');
  return d;
}

export function normalizeBox(input: unknown, label: string): string | null {
  if (input === undefined || input === null || input === '') return null;
  if (typeof input !== 'string' || !GID_RE.test(input.trim())) throw new ApiError('bad_request', `${label} must be a box GID.`);
  return input.trim();
}

export function normalizeToken(input: unknown): string {
  if (typeof input !== 'string') throw new ApiError('bad_request', 'MSP API token is required.');
  const t = input.trim();
  if (t.length < 16 || t.length > 512 || /\s/.test(t)) throw new ApiError('bad_request', 'That does not look like an MSP API token.');
  return t;
}

export function normalizeName(input: unknown): string {
  if (typeof input !== 'string' || !input.trim()) throw new ApiError('bad_request', 'Name is required.');
  const n = input.trim().replace(/\s+/g, ' ');
  if (n.length > 80) throw new ApiError('bad_request', 'Name is too long (80 characters at most).');
  return n;
}

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'account'
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Writes

export async function createAccount(
  env: Env,
  input: { tenantId: string; userId: string; name: string; mspDomain: string; token: string; boxId: string | null; defaultBoxId: string | null; writeEnabled: boolean; verifiedAt: number | null },
  now = Date.now(),
): Promise<AccountRow> {
  const id = newId('acc');
  let slug = slugify(input.name);
  const taken = new Set(
    (await env.DB.prepare('SELECT slug FROM msp_accounts WHERE tenant_id = ?').bind(input.tenantId).all<{ slug: string }>()).results.map((r) => r.slug),
  );
  for (let i = 2; taken.has(slug); i++) slug = `${slugify(input.name).slice(0, 36)}-${i}`;
  const { envelope, keyId } = await seal(env, input.token, tokenContext(input.tenantId, id));
  await env.DB.prepare(
    `INSERT INTO msp_accounts (id, tenant_id, name, slug, msp_domain, box_id, default_box_id, write_enabled, token_ct, token_hint, key_id,
       created_by, created_at, updated_at, verified_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      input.tenantId,
      input.name,
      slug,
      input.mspDomain,
      input.boxId,
      input.defaultBoxId,
      input.writeEnabled ? 1 : 0,
      envelope,
      input.token.slice(-4),
      keyId,
      input.userId,
      now,
      now,
      input.verifiedAt,
    )
    .run();
  return getAccount(env, input.tenantId, id);
}

export async function updateAccount(
  env: Env,
  row: AccountRow,
  patch: { name?: string; mspDomain?: string; token?: string; boxId?: string | null; defaultBoxId?: string | null; writeEnabled?: boolean; verifiedAt?: number | null },
  now = Date.now(),
): Promise<AccountRow> {
  let tokenCt = row.token_ct;
  let tokenHint = row.token_hint;
  let keyId = row.key_id;
  if (patch.token !== undefined) {
    const s = await seal(env, patch.token, tokenContext(row.tenant_id, row.id));
    tokenCt = s.envelope;
    keyId = s.keyId;
    tokenHint = patch.token.slice(-4);
  }
  await env.DB.prepare(
    `UPDATE msp_accounts SET name = ?, msp_domain = ?, box_id = ?, default_box_id = ?, write_enabled = ?, token_ct = ?, token_hint = ?, key_id = ?,
       updated_at = ?, verified_at = ? WHERE tenant_id = ? AND id = ?`,
  )
    .bind(
      patch.name ?? row.name,
      patch.mspDomain ?? row.msp_domain,
      patch.boxId !== undefined ? patch.boxId : row.box_id,
      patch.defaultBoxId !== undefined ? patch.defaultBoxId : row.default_box_id,
      patch.writeEnabled !== undefined ? (patch.writeEnabled ? 1 : 0) : row.write_enabled,
      tokenCt,
      tokenHint,
      keyId,
      now,
      patch.verifiedAt !== undefined ? patch.verifiedAt : row.verified_at,
      row.tenant_id,
      row.id,
    )
    .run();
  return getAccount(env, row.tenant_id, row.id);
}

export async function deleteAccount(env: Env, row: AccountRow): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM msp_accounts WHERE tenant_id = ? AND id = ?').bind(row.tenant_id, row.id),
    env.DB.prepare('UPDATE tenants SET default_account_id = NULL WHERE id = ? AND default_account_id = ?').bind(row.tenant_id, row.id),
  ]);
}

// ---------------------------------------------------------------------------------------------------------------
// Tenant settings

export type TenantSettings = { audit_enabled: boolean; audit_retention_days: number; default_account_id: string | null };

export async function getTenant(env: Env, tenantId: string): Promise<TenantSettings> {
  const r = await env.DB.prepare('SELECT audit_enabled, audit_retention_days, default_account_id FROM tenants WHERE id = ?')
    .bind(tenantId)
    .first<{ audit_enabled: number; audit_retention_days: number; default_account_id: string | null }>();
  return r
    ? { audit_enabled: r.audit_enabled === 1, audit_retention_days: r.audit_retention_days, default_account_id: r.default_account_id }
    : { audit_enabled: true, audit_retention_days: 90, default_account_id: null };
}

export async function putTenant(env: Env, tenantId: string, s: TenantSettings, now = Date.now()): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO tenants (id, audit_enabled, audit_retention_days, default_account_id, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET audit_enabled = excluded.audit_enabled, audit_retention_days = excluded.audit_retention_days,
       default_account_id = excluded.default_account_id, updated_at = excluded.updated_at`,
  )
    .bind(tenantId, s.audit_enabled ? 1 : 0, s.audit_retention_days, s.default_account_id, now)
    .run();
}

// ---------------------------------------------------------------------------------------------------------------
// Audit log

export type MspRequest = { at: number; method: string; path: string; status: number | null; ms: number };

export type AuditEntry = {
  tenantId: string;
  accountId: string | null;
  userId: string;
  actor: 'mcp' | 'dashboard';
  clientId?: string | null;
  action: string;
  args?: unknown;
  mspRequests?: MspRequest[];
  status: 'ok' | 'error' | 'denied';
  error?: string | null;
  durationMs?: number | null;
  requestId?: string | null;
};

const SECRET_KEY_RE = /token|secret|password|passwd|authorization|api[_-]?key/i;

/** Arguments as stored: keys that look secret are replaced, long values cut, the whole capped at 4 KB. */
export function redactArgs(args: unknown): string | null {
  if (args === undefined || args === null) return null;
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > 4) return '…';
    if (typeof v === 'string') return v.length > 500 ? `${v.slice(0, 500)}…` : v;
    if (Array.isArray(v)) return v.slice(0, 50).map((x) => walk(x, depth + 1));
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = SECRET_KEY_RE.test(k) ? '[redacted]' : walk(x, depth + 1);
      return out;
    }
    return v;
  };
  const s = JSON.stringify(walk(args, 0));
  return s.length > 4096 ? `${s.slice(0, 4096)}…` : s;
}

export async function writeAudit(env: Env, e: AuditEntry, now = Date.now()): Promise<void> {
  // Dashboard changes are always kept (they are about the keys themselves); MCP calls follow the org setting.
  if (e.actor === 'mcp' && !(await getTenant(env, e.tenantId)).audit_enabled) return;
  await env.DB.prepare(
    `INSERT INTO audit_log (id, tenant_id, account_id, user_id, actor, client_id, action, args, msp_requests, status, error, duration_ms,
       request_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      newId('aud'),
      e.tenantId,
      e.accountId,
      e.userId,
      e.actor,
      e.clientId ?? null,
      e.action,
      redactArgs(e.args),
      e.mspRequests?.length ? JSON.stringify(e.mspRequests.slice(0, 100)) : null,
      e.status,
      e.error ? e.error.slice(0, 500) : null,
      e.durationMs ?? null,
      e.requestId ?? null,
      now,
    )
    .run();
}

export type AuditRow = {
  seq: number;
  id: string;
  account_id: string | null;
  user_id: string;
  actor: string;
  client_id: string | null;
  action: string;
  args: string | null;
  msp_requests: string | null;
  status: string;
  error: string | null;
  duration_ms: number | null;
  request_id: string | null;
  created_at: number;
};

export async function readAudit(
  env: Env,
  tenantId: string,
  opts: { before?: number; accountId?: string; limit?: number },
): Promise<AuditRow[]> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const where = ['tenant_id = ?'];
  const binds: unknown[] = [tenantId];
  // The cursor is SQLite's rowid (insertion order): rows logged in the same millisecond keep a stable order and
  // none are skipped at a page boundary.
  if (opts.before) {
    where.push('rowid < ?');
    binds.push(opts.before);
  }
  if (opts.accountId) {
    where.push('account_id = ?');
    binds.push(opts.accountId);
  }
  const { results } = await env.DB.prepare(
    `SELECT rowid AS seq, id, account_id, user_id, actor, client_id, action, args, msp_requests, status, error, duration_ms, request_id, created_at
     FROM audit_log WHERE ${where.join(' AND ')} ORDER BY rowid DESC LIMIT ${limit}`,
  )
    .bind(...binds)
    .all<AuditRow>();
  return results;
}

/** Cron: drop audit rows older than each tenant's retention (90 days when unset). */
export async function purgeAudit(env: Env, now = Date.now()): Promise<void> {
  const day = 86_400_000;
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM audit_log WHERE tenant_id IN (SELECT id FROM tenants) AND created_at <
         ? - (SELECT audit_retention_days FROM tenants t WHERE t.id = audit_log.tenant_id) * ?`,
    ).bind(now, day),
    env.DB.prepare('DELETE FROM audit_log WHERE tenant_id NOT IN (SELECT id FROM tenants) AND created_at < ?').bind(now - 90 * day),
  ]);
}
