import { openDatabaseAsync } from 'expo-sqlite';

import type { Database } from './database.ts';
import { initializeDatabase } from './initialize.ts';

let opening: Promise<Database> | undefined;

/** Returns the app's one shared database, opening and migrating it on first use. */
export function getDatabase(): Promise<Database> {
  opening ??= open().catch((error: unknown) => {
    opening = undefined; // Let the next call try again.
    throw error;
  });
  return opening;
}

/** Plain SQLite: the file is NOT encrypted by the app. See README, "Privacy". */
async function open(): Promise<Database> {
  const native = await openDatabaseAsync('budget.db');
  try {
    return await initializeDatabase({
      exec: (sql) => native.execAsync(sql),
      run: (sql, params = []) => native.runAsync(sql, params),
      getFirst: <T>(sql: string, params: (string | number | null)[] = []) => native.getFirstAsync<T>(sql, params),
      getAll: <T>(sql: string, params: (string | number | null)[] = []) => native.getAllAsync<T>(sql, params),
    });
  } catch (error) {
    await native.closeAsync().catch(() => undefined);
    throw error;
  }
}
