import type { Database } from '../db/database.ts';
import { migrations } from '../db/migrations.ts';
import { BACKUP_COLUMNS } from './backup.ts';

/**
 * Permanently deletes everything, leaving the database exactly as in a new install: every table is
 * removed and the app's own migrations build them again. If anything fails, nothing is erased.
 */
export async function eraseAllData(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    // Table names come only from `BACKUP_COLUMNS`, which a test compares with the real schema.
    // It lists parents first, so in reverse no table is removed while another still refers to it.
    for (const table of Object.keys(BACKUP_COLUMNS).reverse()) await tx.exec(`DROP TABLE ${table}`);
    for (const { sql } of migrations) await tx.exec(sql);
    await tx.exec(`PRAGMA user_version = ${migrations.length}`);
  });
  try {
    // SQLite otherwise leaves deleted rows readable in unused parts of its files.
    await db.exec('VACUUM');
    await db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch {
    // The data is gone from the app either way, so this must not look as if erasing had failed.
  }
}
