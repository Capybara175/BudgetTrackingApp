import { createDatabase, type Database, type SqlExecutor } from './database.ts';
import { migrate } from './migrate.ts';
import { migrations } from './migrations.ts';

/** Prepares a freshly opened connection for use. Call once per connection. */
export async function initializeDatabase(connection: SqlExecutor): Promise<Database> {
  const db = createDatabase(connection);
  await db.exec('PRAGMA journal_mode = WAL');

  // Off by default, set per connection, and silently ignored if unsupported, so read it back.
  await db.exec('PRAGMA foreign_keys = ON');
  const row = await db.getFirst<{ foreign_keys: number }>('PRAGMA foreign_keys');
  if (row?.foreign_keys !== 1) throw new Error('Could not enable foreign-key enforcement');

  await migrate(db, migrations);
  return db;
}
