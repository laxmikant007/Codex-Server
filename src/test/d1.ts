// Minimal D1Database shim over Node's built-in node:sqlite, for tests.
// Implements only the subset the repositories use: prepare().bind().first()/all()/run().
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

// node:sqlite is a newish builtin that Vite's resolver doesn't know; load it at runtime.
const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
type Db = InstanceType<typeof DatabaseSync>;

class ShimStmt {
  constructor(private sqlite: Db, private sql: string, private params: unknown[] = []) {}
  bind(...params: unknown[]): ShimStmt {
    return new ShimStmt(this.sqlite, this.sql, params);
  }
  async first<T = Record<string, unknown>>(col?: string): Promise<T | null> {
    const row = this.sqlite.prepare(this.sql).get(...(this.params as never[])) as Record<string, unknown> | undefined;
    if (row === undefined) return null;
    return (col ? (row[col] as T) : (row as T)) ?? null;
  }
  async all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: true; meta: object }> {
    const results = this.sqlite.prepare(this.sql).all(...(this.params as never[])) as T[];
    return { results, success: true, meta: {} };
  }
  async run(): Promise<{ success: true; meta: { changes: number; last_row_id: number } }> {
    const info = this.sqlite.prepare(this.sql).run(...(this.params as never[]));
    return { success: true, meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
  }
}

export class ShimD1 {
  constructor(private sqlite: Db) {}
  prepare(sql: string): ShimStmt {
    return new ShimStmt(this.sqlite, sql);
  }
}

/** In-memory D1 with all migrations applied, ready for repository tests. */
export function makeTestDb(migrationsDir = join(process.cwd(), 'migrations')): ShimD1 {
  const sqlite = new DatabaseSync(':memory:');
  // D1 does not enforce foreign keys by default (migration 0002 relies on this);
  // node:sqlite enforces them, so turn them off to match D1's behaviour.
  sqlite.exec('PRAGMA foreign_keys = OFF;');
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const f of files) sqlite.exec(readFileSync(join(migrationsDir, f), 'utf8'));
  return new ShimD1(sqlite);
}
