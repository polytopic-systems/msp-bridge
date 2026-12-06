/** A small D1 stand-in over node:sqlite, enough for the store's queries in tests. */
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';

class Stmt {
  constructor(
    private db: DatabaseSync,
    private sql: string,
    private args: unknown[] = [],
  ) {}
  bind(...args: unknown[]) {
    return new Stmt(this.db, this.sql, args);
  }
  private conv() {
    return this.args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? (a ? 1 : 0) : a)) as never[];
  }
  async first<T>() {
    return (this.db.prepare(this.sql).get(...this.conv()) as T) ?? null;
  }
  async all<T>() {
    return { results: this.db.prepare(this.sql).all(...this.conv()) as T[] };
  }
  async run() {
    this.db.prepare(this.sql).run(...this.conv());
    return { success: true };
  }
  runSync() {
    this.db.prepare(this.sql).run(...this.conv());
  }
}

export function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(resolve(process.cwd(), 'migrations/0001_init.sql'), 'utf8'));
  return {
    prepare: (sql: string) => new Stmt(db, sql),
    batch: async (stmts: Stmt[]) => {
      db.exec('BEGIN');
      try {
        for (const s of stmts) s.runSync();
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return [];
    },
    raw: db,
  } as unknown as D1Database & { raw: DatabaseSync };
}
