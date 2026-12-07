/** Self-host path: schema created at runtime on an empty D1, SITE_URL defaults, /app setup notice. */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../src/env';
import { ensureSchema, resetSchemaCheck, statements } from '../src/schema';
import worker, { withDefaults } from '../src/index';

function d1(db: DatabaseSync) {
  const stmt = (sql: string, args: unknown[] = []) => ({
    sql,
    args,
    bind: (...a: unknown[]) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
    run: async () => (db.prepare(sql).run(...(args as never[])), { success: true }),
    first: async () => db.prepare(sql).get(...(args as never[])) ?? null,
  });
  return {
    prepare: (sql: string) => stmt(sql),
    batch: async (list: ReturnType<typeof stmt>[]) => {
      db.exec('BEGIN');
      try {
        for (const s of list) db.prepare(s.sql).run(...(s.args as never[]));
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return [];
    },
  } as unknown as D1Database;
}

const tables = (db: DatabaseSync) =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map((r) => r.name);
const applied = (db: DatabaseSync) => (db.prepare('SELECT name FROM d1_migrations').all() as { name: string }[]).map((r) => r.name);

beforeEach(() => resetSchemaCheck());

describe('runtime schema check', () => {
  it('splits the migration into its statements', () => {
    const sql = readFileSync(resolve(process.cwd(), 'migrations/0001_init.sql'), 'utf8');
    const parts = statements(sql);
    expect(parts.length).toBeGreaterThan(3);
    for (const p of parts) expect(p).toMatch(/^(CREATE|INSERT|ALTER)/i);
  });

  it('creates the schema on an empty database and records it the way wrangler does', async () => {
    const db = new DatabaseSync(':memory:');
    await ensureSchema({ DB: d1(db) } as Env);
    expect(tables(db)).toEqual(expect.arrayContaining(['msp_accounts', 'd1_migrations']));
    expect(applied(db)).toEqual(['0001_init.sql']);
    resetSchemaCheck();
    await ensureSchema({ DB: d1(db) } as Env); // second run is a no-op
    expect(applied(db)).toEqual(['0001_init.sql']);
  });

  it('leaves a database migrated by wrangler alone, and adopts tables made without the migrations table', async () => {
    const db = new DatabaseSync(':memory:');
    db.exec(readFileSync(resolve(process.cwd(), 'migrations/0001_init.sql'), 'utf8'));
    await ensureSchema({ DB: d1(db) } as Env);
    expect(applied(db)).toEqual(['0001_init.sql']);
  });
});

describe('self-host defaults', () => {
  const base = { SITE_ENV: 'production', SITE_URL: '', CLERK_AUTHORIZED_PARTIES: '', CLERK_PUBLISHABLE_KEY: '' } as unknown as Env;

  it('uses the request origin when SITE_URL is empty, and keeps a set one', () => {
    const e = withDefaults(base, new URL('https://my-msp-bridge.acme.workers.dev/mcp'));
    expect(e.SITE_URL).toBe('https://my-msp-bridge.acme.workers.dev');
    expect(e.CLERK_AUTHORIZED_PARTIES).toBe('https://my-msp-bridge.acme.workers.dev');
    const set = { ...base, SITE_URL: 'https://msp.example.com', CLERK_AUTHORIZED_PARTIES: 'https://msp.example.com' } as Env;
    expect(withDefaults(set, new URL('https://other.example/'))).toBe(set);
  });

  it('shows a setup page at /app until Clerk keys are set, and the MCP metadata uses the Worker URL', async () => {
    const env = { ...base, DB: d1(new DatabaseSync(':memory:')) } as Env;
    const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext;
    const app = await worker.fetch(new Request('https://my-msp-bridge.acme.workers.dev/app'), env, ctx);
    expect(app.status).toBe(503);
    expect(await app.text()).toContain('CLERK_PUBLISHABLE_KEY');
    const meta = await worker.fetch(new Request('https://my-msp-bridge.acme.workers.dev/.well-known/oauth-protected-resource/mcp'), env, ctx);
    expect(((await meta.json()) as { resource: string }).resource).toBe('https://my-msp-bridge.acme.workers.dev/mcp');
  });
});
