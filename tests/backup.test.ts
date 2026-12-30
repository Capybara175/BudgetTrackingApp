import assert from 'node:assert/strict';
import { test } from 'node:test';

import { initializeDatabase } from '../src/db/initialize.ts';
import { createAccountsRepository } from '../src/repositories/accounts.ts';
import { BACKUP_COLUMNS, createBackupRepository } from '../src/repositories/backup.ts';
import { createBudgetsRepository } from '../src/repositories/budgets.ts';
import { createCategoriesRepository } from '../src/repositories/categories.ts';
import { createRecurringRepository } from '../src/repositories/recurring.ts';
import { createSavingsRepository } from '../src/repositories/savings.ts';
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
    savings: createSavingsRepository(db, now),
    budgets: createBudgetsRepository(db, now),
    settings: createSettingsRepository(db),
  };
  const everything = async () => ({
    accounts: await app.accounts.list(),
    categories: await app.categories.list(),
    transactions: await app.transactions.list(),
    recurring: await app.recurring.list(),
    goals: await app.savings.list(),
    budgets: await app.budgets.list(),
    entries: (await Promise.all((await app.savings.list()).map((goal) => app.savings.entries(goal.id)))).flat(),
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
  await app.recurring.create({ ...base, amountMinor: 700, note: 'Food', frequency: 'workday', startDate: '2026-01-14', endDate: null });
  await app.recurring.addDue();
  await app.categories.setArchived('builtin-expense-health', true);
  await app.categories.rename('builtin-expense-food', 'Groceries');
  const goal = await app.savings.create({
    name: 'Challenge', currencyCode: 'PHP', accountId: card.id, targetDate: null, plan: { boxStepMinor: 100, boxCount: 3 },
  });
  await app.savings.fillBox(goal.id, 3, '2026-01-15');
  await app.savings.addEntry(goal.id, { type: 'withdrawal', amountMinor: 50, entryDate: '2026-01-15', note: null });
  await app.savings.setStatus(goal.id, 'paused');
  await app.budgets.create(
    { currencyCode: 'PHP', startDate: '2026-01-01', endDate: '2026-01-31', limitMinor: 9_000 },
    [{ categoryId: pets.id, limitMinor: 4_000 }],
  );
  await app.settings.setPreferredCurrency('PHP');
  await app.settings.setPeriodRules({ monthStartDay: 15, firstDayOfWeek: 0 });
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
    goals: 1,
    budgets: 1,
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
  ['missing savings', (f) => { delete f.tables.savings_goals; }, /damaged/],
  ['an entry without its goal', (f) => { f.tables.savings_goals = []; }, /damaged/],
  ['two goals with the same name', (f) => {
    f.tables.savings_goals!.push({ ...f.tables.savings_goals![0], id: 'copy', name: 'CHALLENGE' });
  }, /damaged/],
  ['an unsupported goal currency', (f) => {
    Object.assign(f.tables.savings_goals![0]!, { currency_code: 'ZZZ', account_id: null });
  }, /damaged/],
  ['more withdrawn than saved', (f) => { f.tables.savings_entries![1]!.amount_minor = 301; }, /damaged/],
  ['a goal with more saved than can be shown', (f) => {
    const entry = { ...f.tables.savings_entries![0], box_number: null, amount_minor: Number.MAX_SAFE_INTEGER };
    f.tables.savings_entries!.push({ ...entry, id: 'a' });
  }, /damaged/],
  ['an account with more set aside than can be shown', (f) => {
    const goal = { ...f.tables.savings_goals![0], id: 'g', name: 'Second' };
    const entry = { ...f.tables.savings_entries![0], box_number: null, amount_minor: Number.MAX_SAFE_INTEGER };
    f.tables.savings_goals!.push(goal);
    f.tables.savings_entries!.push({ ...entry, id: 'a', goal_id: 'g' });
  }, /damaged/],
  ['a box outside the challenge', (f) => { f.tables.savings_entries![0]!.box_number = 4; }, /damaged/],
  ['a box with the wrong amount', (f) => { f.tables.savings_entries![0]!.amount_minor = 299; }, /damaged/],
  ['missing budgets', (f) => { delete f.tables.budgets; }, /damaged/],
  ['an unsupported budget currency', (f) => { f.tables.budgets![0]!.currency_code = 'ZZZ'; }, /damaged/],
  ['category limits above the budget', (f) => { f.tables.budget_categories![0]!.limit_minor = 9_001; }, /damaged/],
  ['a budget that ends before it starts', (f) => { f.tables.budgets![0]!.end_date = '2025-12-31'; }, /damaged/],
  ['an impossible month start', (f) => { f.tables.settings![0]!.month_start_day = 32; }, /damaged/],
  ['a missing setting', (f) => { delete f.tables.settings![0]!.first_day_of_week; }, /damaged/],
  ['an impossible version', (f) => { f.version = 0; }, /damaged/],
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

const DEFAULT_RULES = { monthStartDay: 1, firstDayOfWeek: 1 };
function removeBudgets(file: BackupFile) {
  delete file.tables.budgets;
  delete file.tables.budget_categories;
}
function removePeriodSettings(file: BackupFile) {
  delete file.tables.settings![0]!.month_start_day;
  delete file.tables.settings![0]!.first_day_of_week;
}

test('a version 1 backup, made before savings existed, still restores', async () => {
  const source = await setupSample();
  const { goals: _g, entries: _e, ...expected } = await source.everything();
  const file = JSON.parse(await source.backup.create()) as BackupFile;
  removeBudgets(file);
  removePeriodSettings(file);
  file.version = 1;
  delete file.tables.savings_goals;
  delete file.tables.savings_entries;
  const target = await setupSample();
  assert.equal((await target.backup.preview(JSON.stringify(file))).goals, 0);
  await target.backup.restore(JSON.stringify(file));
  const { goals, entries, ...restored } = await target.everything();
  assert.deepEqual([goals, entries], [[], []]);
  const balances = expected.accounts.map((account) => ({
    ...account, setAsideMinor: 0, availableMinor: account.balanceMinor,
  }));
  assert.deepEqual(restored, { ...expected, accounts: balances, budgets: [], settings: { ...expected.settings, ...DEFAULT_RULES } });
});

test('a version 2 backup, made before period settings existed, still restores', async () => {
  const source = await setupSample();
  const expected = await source.everything();
  const file = JSON.parse(await source.backup.create()) as BackupFile;
  removeBudgets(file);
  removePeriodSettings(file);
  file.version = 2;
  const target = await setupSample();
  await target.backup.restore(JSON.stringify(file));
  assert.deepEqual(await target.everything(), {
    ...expected, budgets: [], settings: { ...expected.settings, ...DEFAULT_RULES },
  });
});

test('a version 3 backup, made before budgets existed, still restores', async () => {
  const source = await setupSample();
  const file = JSON.parse(await source.backup.create()) as BackupFile;
  removeBudgets(file);
  file.version = 3;
  const target = await setupSample();
  await target.backup.restore(JSON.stringify(file));
  assert.deepEqual(await target.everything(), { ...(await source.everything()), budgets: [] });
});

test('a version 4 backup, made before work days existed, still restores', async () => {
  const source = await setupSample();
  const file = JSON.parse(await source.backup.create()) as BackupFile;
  assert.equal(file.version, 5);
  file.version = 4;
  const target = await setup();
  await target.backup.restore(JSON.stringify(file));
  assert.deepEqual(await target.everything(), await source.everything());
});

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
