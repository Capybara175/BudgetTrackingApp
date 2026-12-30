import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import type { Database, SqlExecutor } from '../src/db/database.ts';
import { initializeDatabase } from '../src/db/initialize.ts';
import { createAccountsRepository } from '../src/repositories/accounts.ts';
import { createBackupRepository } from '../src/repositories/backup.ts';
import { createBudgetsRepository } from '../src/repositories/budgets.ts';
import { createCategoriesRepository } from '../src/repositories/categories.ts';
import { eraseAllData } from '../src/repositories/erase.ts';
import { createRecurringRepository } from '../src/repositories/recurring.ts';
import { createSavingsRepository } from '../src/repositories/savings.ts';
import { createSettingsRepository } from '../src/repositories/settings.ts';
import { createTransactionsRepository } from '../src/repositories/transactions.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

const now = () => new Date(2026, 0, 15, 12);
const NOTE = 'a very private note';

/** Puts something in every table and changes what a new install starts with. */
async function fill(db: Database) {
  const categories = createCategoriesRepository(db);
  const pets = await categories.create({ name: 'Pets', type: 'expense' });
  await categories.rename('builtin-expense-food', 'Groceries');
  await categories.setArchived('builtin-expense-health', true);
  const { id: accountId } = await createAccountsRepository(db).create({
    name: 'Bank', accountType: 'bank', currencyCode: 'PHP', openingBalanceMinor: 5_000,
  });
  const base = { amountMinor: 100, type: 'expense', currencyCode: 'PHP', categoryId: pets.id, accountId, note: NOTE } as const;
  await createTransactionsRepository(db).create({ ...base, transactionDate: '2026-01-10' });
  await createRecurringRepository(db, now).create({ ...base, frequency: 'daily', startDate: '2026-01-14', endDate: null });
  const savings = createSavingsRepository(db, now);
  const goal = await savings.create({ name: 'Trip', currencyCode: 'PHP', accountId, targetDate: null, plan: { targetMinor: 10 } });
  await savings.addEntry(goal.id, { type: 'contribution', amountMinor: 1, entryDate: '2026-01-15', note: NOTE });
  await createBudgetsRepository(db).create(
    { currencyCode: 'PHP', startDate: '2026-01-01', endDate: '2026-01-31', limitMinor: 500 },
    [{ categoryId: pets.id, limitMinor: 100 }],
  );
  const settings = createSettingsRepository(db);
  await settings.setPreferredCurrency('PHP');
  await settings.setPeriodRules({ monthStartDay: 15, firstDayOfWeek: 0 });
}

/** The whole database: structure, version and rows. */
async function dump(db: SqlExecutor) {
  const schema = await db.getAll<{ type: string; name: string; sql: string | null }>(
    'SELECT type, name, sql FROM sqlite_schema ORDER BY type, name',
  );
  const rows: Record<string, Record<string, unknown>[]> = {};
  for (const { type, name } of schema) {
    if (type === 'table') rows[name] = await db.getAll(`SELECT * FROM ${name} ORDER BY rowid`);
  }
  return { schema, version: await db.getFirst('PRAGMA user_version'), rows };
}

/** When something was created necessarily differs between two databases. */
const withoutTimes = ({ rows, ...rest }: Awaited<ReturnType<typeof dump>>) => ({
  ...rest,
  rows: Object.fromEntries(
    Object.entries(rows).map(([table, items]) => [
      table,
      items.map(({ created_at: _c, updated_at: _u, ...item }) => item),
    ]),
  ),
});

test('after erasing, the database is the same as in a new install', async () => {
  const db = await initializeDatabase(openNodeConnection());
  await fill(db);
  const { rows } = await dump(db);
  for (const [table, items] of Object.entries(rows)) assert.ok(items.length > 0, `${table} should not be empty`);
  await eraseAllData(db);
  const fresh = await initializeDatabase(openNodeConnection());
  assert.deepEqual(withoutTimes(await dump(db)), withoutTimes(await dump(fresh)));
});

test('the app works normally after erasing, and can be erased again', async () => {
  const db = await initializeDatabase(openNodeConnection());
  await fill(db);
  await eraseAllData(db);
  assert.equal(await createRecurringRepository(db, now).addDue(), 0);
  assert.equal((await db.getFirst<{ foreign_keys: number }>('PRAGMA foreign_keys'))?.foreign_keys, 1);
  await fill(db);
  await eraseAllData(db);
  assert.deepEqual(await createTransactionsRepository(db).list(), []);
});

test('a backup made before erasing brings everything back', async () => {
  const db = await initializeDatabase(openNodeConnection());
  await fill(db);
  const before = await dump(db);
  const backup = createBackupRepository(db);
  const file = await backup.create();
  await eraseAllData(db);
  await backup.restore(file);
  assert.deepEqual((await dump(db)).rows, before.rows);
});

test('if erasing fails at any step, nothing is erased', async () => {
  const connection = openNodeConnection();
  let stepsLeft = Infinity;
  let steps = 0;
  const db = await initializeDatabase({
    ...connection,
    exec: async (sql) => {
      if (!/^(BEGIN|COMMIT|ROLLBACK)/.test(sql)) {
        steps += 1;
        if (stepsLeft <= 0) throw new Error('database or disk is full');
        stepsLeft -= 1;
      }
      return connection.exec(sql);
    },
  });
  await fill(db);
  const before = await dump(db);
  // Learn how many steps there are, in a copy that may be erased.
  const copy = await createBackupRepository(db).create();
  steps = 0;
  await eraseAllData(db);
  const total = steps;
  assert.ok(total > 10);
  await createBackupRepository(db).restore(copy);

  // The last two steps only tidy the files, after everything has been erased.
  for (let failAt = 0; failAt < total - 2; failAt += 1) {
    stepsLeft = failAt;
    await assert.rejects(eraseAllData(db), /full/, `step ${failAt}`);
    stepsLeft = Infinity;
    assert.deepEqual((await dump(db)).rows, before.rows, `failed at step ${failAt}`);
  }
});

test('failing to tidy the file afterwards is not reported as a failure to erase', async () => {
  const connection = openNodeConnection();
  const db = await initializeDatabase({
    ...connection,
    exec: async (sql) => {
      if (sql.includes('VACUUM')) throw new Error('database or disk is full');
      return connection.exec(sql);
    },
  });
  await fill(db);
  await eraseAllData(db);
  assert.deepEqual(await createTransactionsRepository(db).list(), []);
});

test('erased notes no longer appear in the database files', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'budget-erase-'));
  const connection = openNodeConnection(join(directory, 'test.db'));
  try {
    const db = await initializeDatabase(connection);
    await fill(db);
    const contains = () => readdirSync(directory).some((name) => readFileSync(join(directory, name)).includes(NOTE));
    assert.equal(contains(), true);
    await eraseAllData(db);
    // Checked while still open, because closing would tidy up by itself.
    assert.equal(contains(), false);
  } finally {
    connection.close();
    rmSync(directory, { recursive: true });
  }
});
