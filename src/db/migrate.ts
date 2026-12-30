import type { Database } from './database.ts';

export interface Migration {
  /** Position in the list, starting at 1. Stored in SQLite's `user_version`. */
  version: number;
  sql: string;
}

/** Applies pending migrations in order, each in its own transaction along with its version number. */
export async function migrate(db: Database, migrations: readonly Migration[]): Promise<void> {
  if (migrations.some((migration, index) => migration.version !== index + 1)) {
    throw new Error('Migrations must be numbered 1, 2, 3, ... in order');
  }

  const row = await db.getFirst<{ user_version: number }>('PRAGMA user_version');
  if (!row) throw new Error('Could not read the database version');
  if (row.user_version > migrations.length) {
    throw new Error('This database was created by a newer version of the app');
  }

  for (const migration of migrations.slice(row.user_version)) {
    await db.transaction(async (tx) => {
      await tx.exec(migration.sql);
      // PRAGMA cannot take bound parameters; the version is a number checked above.
      await tx.exec(`PRAGMA user_version = ${migration.version}`);
    });
  }
}
