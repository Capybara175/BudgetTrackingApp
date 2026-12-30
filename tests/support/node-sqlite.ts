import { DatabaseSync } from 'node:sqlite';

import type { SqlExecutor } from '../../src/db/database.ts';

/** Runs the app's real SQL against Node's built-in SQLite. Test use only. */
export function openNodeConnection(path = ':memory:'): SqlExecutor & { close(): void } {
  // expo-sqlite leaves foreign keys at SQLite's default (off), so start from the same place.
  const raw = new DatabaseSync(path, { enableForeignKeyConstraints: false });
  return {
    async exec(sql) {
      raw.exec(sql);
    },
    async run(sql, params = []) {
      return { changes: Number(raw.prepare(sql).run(...params).changes) };
    },
    async getFirst<T>(sql: string, params: (string | number | null)[] = []) {
      const row = raw.prepare(sql).get(...params);
      // Copy into a plain object, which is what expo-sqlite returns.
      return row ? ({ ...row } as T) : null;
    },
    async getAll<T>(sql: string, params: (string | number | null)[] = []) {
      return raw.prepare(sql).all(...params).map((row) => ({ ...row }) as T);
    },
    close: () => raw.close(),
  };
}
