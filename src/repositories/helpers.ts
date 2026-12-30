import type { SqlExecutor } from '../db/database.ts';

/** SQLite's generator is seeded by the operating system, so 128 random bits make a unique id. */
export async function newId(db: SqlExecutor): Promise<string> {
  const row = await db.getFirst<{ id: string }>('SELECT lower(hex(randomblob(16))) AS id');
  if (!row) throw new Error('Could not generate an id');
  return row.id;
}

/**
 * SQLite sums 64-bit integers, which JavaScript numbers cannot always hold. Select totals as text
 * and convert them here, so that one that is too large is refused instead of silently rounded.
 */
export function exactTotal(total: string): number {
  const value = Number(total);
  if (!Number.isSafeInteger(value)) throw new RangeError('This total is too large to show exactly');
  return value;
}

/**
 * Two names are the same if their keys are equal. Compared in JavaScript because SQLite only
 * ignores case for the letters A to Z.
 */
export const nameKey = (name: string) => name.trim().normalize('NFC').toLowerCase();

/**
 * Returns what is wrong with a name, or null. `others` are the items it must differ from.
 */
export function nameProblem(name: string, others: readonly { name: string; isArchived: boolean }[]): string | null {
  if (!nameKey(name)) return 'Enter a name';
  const clash = others.find((other) => nameKey(other.name) === nameKey(name));
  if (!clash) return null;
  return clash.isArchived ? 'An archived item already has this name. Restore it instead' : 'This name is already used';
}
