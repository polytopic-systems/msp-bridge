/**
 * Makes sure the D1 schema is in place, for self-hosted copies deployed with the Deploy to Cloudflare button, where
 * the deploy step may not run `wrangler d1 migrations apply`. Uses wrangler's own `d1_migrations` table, so a database
 * migrated with wrangler (staging, production) is left alone: each file is applied once, by whichever runs first.
 */
import init0001 from '../migrations/0001_init.sql';
import type { Env } from './env';

const MIGRATIONS: Array<[name: string, sql: string]> = [['0001_init.sql', init0001]];

/** Statements of a migration file: comments dropped, split on the `;` that ends each statement. */
export function statements(sql: string): string[] {
  return sql
    .split('\n')
    .map((line) => line.replace(/--.*$/, ''))
    .join('\n')
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

let ready: Promise<void> | null = null;

export function ensureSchema(env: Env): Promise<void> {
  ready ??= migrate(env).catch((e) => {
    ready = null; // try again on the next request
    throw e;
  });
  return ready;
}

/** For tests. */
export function resetSchemaCheck(): void {
  ready = null;
}

async function migrate(env: Env): Promise<void> {
  await env.DB.prepare(
    'CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)',
  ).run();
  const done = new Set(((await env.DB.prepare('SELECT name FROM d1_migrations').all<{ name: string }>()).results ?? []).map((r) => r.name));
  for (const [name, sql] of MIGRATIONS) {
    if (done.has(name)) continue;
    const record = env.DB.prepare('INSERT OR IGNORE INTO d1_migrations (name) VALUES (?)').bind(name);
    try {
      await env.DB.batch([...statements(sql).map((s) => env.DB.prepare(s)), record]);
    } catch (e) {
      // Another request got there first, or the tables predate the migrations table: record it and go on.
      if (!/already exists/i.test(String((e as Error)?.message ?? e))) throw e;
      await record.run();
    }
  }
}
