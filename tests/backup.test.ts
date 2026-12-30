import assert from 'node:assert/strict';
import { test } from 'node:test';

import { initializeDatabase } from '../src/db/initialize.ts';
import { createAccountsRepository } from '../src/repositories/accounts.ts';
import { BACKUP_COLUMNS, createBackupRepository } from '../src/repositories/backup.ts';
import { createCategoriesRepository } from '../src/repositories/categories.ts';
import { createRecurringRepository } from '../src/repositories/recurring.ts';
import { createSettingsRepository } from '../src/repositories/settings.ts';
import { createTransactionsRepository } from '../src/repositories/transactions.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

const now = () => new Date(2026, 0, 15, 12);

async function setup() {
  const db = await initializeDatabase(openNodeConnection());
  const app = {
    accounts: createAccountsRepository(db),
    categories: createCategoriesRepository(db),
    transactions: createTransactionsRepository(db, now),
    recurring: createRecurringRepository(db, now),
    settings: createSettingsRepository(db),
  };
  const everything = async () => ({
    accounts: await app.accounts.list(),
    categories: await app.categories.list(),
    transactions: await app.transactions.list(),
    recurring: await app.recurring.list(),
    settings: await app.settings.get(),
  });
  return { ...app, db, backup: createBackupRepository(db, now), everything };
}

async function setupSample() {
  const app = await setup();
  const pets = await app.categories.create({ name: 'Pets', type: 'expense' });
  const card = await app.accounts.create({ name: 'Card', accountType: 'credit_card', currencyCode: 'PHP', openingBalanceMinor: -5000 });
  const base = { type: 'expense', currencyCode: 'PHP', categoryId: pets.id, accountId: card.id } as const;
  for (const note of ['first', 'second "quoted" é ₱\n', null]) {
    await app.transactions.create({ ...base, amountMinor: 1050, transactionDate: '2026-01-10', note });
  }
  await app.recurring.create({ ...base, amountMinor: 700, note: 'Food', frequency: 'daily', startDate: '2026-01-14', endDate: null });
  await app.recurring.addDue();
  await app.categories.setArchived('builtin-expense-health', true);
  await app.categories.rename('builtin-expense-food', 'Groceries');
  await app.settings.setPreferredCurrency('PHP');
  return app;
}

test('a backup restored into a new app brings back everything', async () => {
  const source = await setupSample();
  const target = await setup();
  await target.backup.restore(await source.backup.create());
  assert.deepEqual(await target.everything(), await source.everything());
  assert.equal(await target.recurring.addDue(), 0);
});

test('restoring replaces the current data', async () => {
  const app = await setupSample();
  const before = await app.everything();
  const file = await app.backup.create();
  await app.categories.create({ name: 'Later', type: 'income' });
  for (const { id } of before.transactions) await app.transactions.delete(id);
  await app.settings.setPreferredCurrency('USD');
  await app.backup.restore(file);
  assert.deepEqual(await app.everything(), before);
});

test('the preview describes the file and what it would replace, without changing anything', async () => {
  const source = await setupSample();
  const target = await setup();
  const before = await target.everything();
  assert.deepEqual(await target.backup.preview(await source.backup.create()), {
    createdAt: now().toISOString(),
    transactions: 5,
    accounts: 1,
    categories: 13,
    recurring: 1,
    replacedTransactions: 0,
  });
  assert.deepEqual(await target.everything(), before);
});

test('every column of every table is part of the backup', async () => {
  const { db } = await setup();
  const tables = await db.getAll<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table'");
  const actual: Record<string, string[]> = {};
  for (const { name } of tables) {
    actual[name] = (await db.getAll<{ name: string }>('SELECT name FROM pragma_table_info(?)', [name])).map((c) => c.name).sort();
  }
  const covered = Object.fromEntries(Object.entries(BACKUP_COLUMNS).map(([table, columns]) => [table, [...columns].sort()]));
  assert.deepEqual(covered, actual);
});

type Row = Record<string, unknown>;
interface BackupFile { format: string; version: number; tables: Record<string, Row[]> }
const damage: [string, (file: BackupFile) => void, RegExp][] = [
  ['another kind of JSON file', (f) => { f.format = 'other'; }, /not a Budget Tracker backup/],
  ['a file from a newer app', (f) => { f.version = 99; }, /newer version/],
  ['a missing table', (f) => { delete f.tables.accounts; }, /damaged/],
  ['a missing column', (f) => { delete f.tables.transactions?.[0]?.amount_minor; }, /damaged/],
  ['a fractional amount', (f) => { f.tables.transactions![0]!.amount_minor = 1.5; }, /damaged/],
  ['a nested value', (f) => { f.tables.transactions![0]!.note = {}; }, /damaged/],
  ['an impossible date', (f) => { f.tables.transactions![4]!.transaction_date = '2026-02-30'; }, /damaged/],
  ['a missing category', (f) => { f.tables.categories!.pop(); }, /damaged/],
  ['a repeated id', (f) => { f.tables.transactions![1]!.id = f.tables.transactions![0]!.id; }, /damaged/],
  ['an unsupported currency', (f) => { f.tables.settings![0]!.preferred_currency_code = 'ZZZ'; }, /damaged/],
  ['two categories with the same name', (f) => { f.tables.categories!.at(-1)!.name = 'TRANSPORT'; }, /damaged/],
  ['missing settings', (f) => { f.tables.settings = []; }, /damaged/],
];
for (const [name, change, error] of damage) {
  test(`restore refuses ${name} and keeps the current data`, async () => {
    const app = await setupSample();
    const before = await app.everything();
    const file = JSON.parse(await app.backup.create()) as BackupFile;
    change(file);
    await assert.rejects(app.backup.preview(JSON.stringify(file)), error);
    await assert.rejects(app.backup.restore(JSON.stringify(file)), error);
    assert.deepEqual(await app.everything(), before);
  });
}

test('a full phone is not reported as a damaged file', async () => {
  const file = await (await setupSample()).backup.create();
  const connection = openNodeConnection();
  let isFull = false;
  const db = await initializeDatabase({
    ...connection,
    run: async (sql, params) => {
      if (isFull && sql.startsWith('INSERT INTO transactions')) throw new Error('database or disk is full');
      return connection.run(sql, params);
    },
  });
  const categories = createCategoriesRepository(db);
  const before = await categories.list();
  isFull = true;
  await assert.rejects(createBackupRepository(db).restore(file), /could not be restored/);
  assert.deepEqual(await categories.list(), before);
});

test('restore refuses text that is cut short or is not JSON', async () => {
  const { backup } = await setupSample();
  const file = await backup.create();
  for (const text of [file.slice(0, -10), '', 'date,type', 'null', '[]']) {
    await assert.rejects(backup.restore(text), /not a Budget Tracker backup/);
  }
});
