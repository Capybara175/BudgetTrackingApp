import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createDatabase } from '../src/db/database.ts';
import { initializeDatabase } from '../src/db/initialize.ts';
import { migrate } from '../src/db/migrate.ts';
import { migrations } from '../src/db/migrations.ts';
import { limitsToCopy } from '../src/domain/budgets.ts';
import { ValidationError } from '../src/domain/errors.ts';
import type { TransactionInput } from '../src/domain/transaction-input.ts';
import { createAccountsRepository } from '../src/repositories/accounts.ts';
import { createBudgetsRepository, type BudgetInput } from '../src/repositories/budgets.ts';
import { createCategoriesRepository } from '../src/repositories/categories.ts';
import { createReportsRepository } from '../src/repositories/reports.ts';
import { createSavingsRepository } from '../src/repositories/savings.ts';
import { createSettingsRepository } from '../src/repositories/settings.ts';
import { createTransactionsRepository } from '../src/repositories/transactions.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

const FOOD = 'builtin-expense-food';
const TRANSPORT = 'builtin-expense-transport';
const SALARY = 'builtin-income-salary';
const JANUARY: BudgetInput = { currencyCode: 'PHP', startDate: '2026-01-01', endDate: '2026-01-31', limitMinor: 10_000 };
const LUNCH: TransactionInput = {
  amountMinor: 1_000, type: 'expense', currencyCode: 'PHP', transactionDate: '2026-01-15', categoryId: FOOD,
};

async function setup() {
  const db = await initializeDatabase(openNodeConnection());
  const budgets = createBudgetsRepository(db);
  return {
    db, budgets,
    accounts: createAccountsRepository(db),
    categories: createCategoriesRepository(db),
    reports: createReportsRepository(db),
    savings: createSavingsRepository(db),
    settings: createSettingsRepository(db),
    transactions: createTransactionsRepository(db),
    /** Spent in total, on food and on transport, for the only budget. */
    spent: async () => {
      const [budget] = await budgets.list();
      assert.ok(budget);
      const of = (id: string) => budget.categories.find(({ categoryId }) => categoryId === id)?.spentMinor;
      return [budget.spentMinor, of(FOOD), of(TRANSPORT)];
    },
  };
}

async function setupJanuary() {
  const app = await setup();
  const budget = await app.budgets.create(JANUARY, [
    { categoryId: FOOD, limitMinor: 3_000 },
    { categoryId: TRANSPORT, limitMinor: 2_000 },
  ]);
  return { ...app, budget };
}

const refusesFields = (promise: Promise<unknown>, ...fields: string[]) =>
  assert.rejects(promise, (error) => {
    assert.ok(error instanceof ValidationError, String(error));
    assert.deepEqual(error.issues.map((issue) => issue.field).sort(), fields.sort());
    return true;
  });

test('a budget needs only a period, a currency and an overall limit', async () => {
  const { budgets } = await setup();
  const created = await budgets.create(JANUARY);
  assert.deepEqual(await budgets.list(), [created]);
  const { id: _id, createdAt: _c, updatedAt: _u, ...details } = created;
  assert.deepEqual(details, {
    ...JANUARY, spentMinor: 0, remainingMinor: 10_000, allocatedMinor: 0, otherSpentMinor: 0, categories: [],
  });
});

test('spent and remaining are shown overall, per category and for all other categories', async () => {
  const { budgets, transactions } = await setupJanuary();
  await transactions.create(LUNCH);
  await transactions.create({ ...LUNCH, amountMinor: 2_500 });
  await transactions.create({ ...LUNCH, amountMinor: 400, categoryId: 'builtin-expense-health' });
  const [budget] = await budgets.list();
  assert.ok(budget);
  assert.deepEqual(
    [budget.spentMinor, budget.remainingMinor, budget.allocatedMinor, budget.otherSpentMinor],
    [3_900, 6_100, 5_000, 400],
  );
  assert.deepEqual(budget.categories, [
    { categoryId: FOOD, name: 'Food', isArchived: false, limitMinor: 3_000, spentMinor: 3_500, remainingMinor: -500 },
    { categoryId: TRANSPORT, name: 'Transport', isArchived: false, limitMinor: 2_000, spentMinor: 0, remainingMinor: 2_000 },
  ]);
});

test('overspending gives a negative remainder', async () => {
  const { budgets, transactions } = await setupJanuary();
  await transactions.create({ ...LUNCH, amountMinor: 10_001 });
  assert.equal((await budgets.list())[0]?.remainingMinor, -1);
});

test('only expenses in the currency and period count, including both end days and future dates', async () => {
  const { accounts, transactions, savings, spent } = await setupJanuary();
  const bank = await accounts.create({ name: 'Bank', accountType: 'bank', currencyCode: 'PHP', openingBalanceMinor: 0 });
  for (const transactionDate of ['2025-12-31', '2026-02-01']) await transactions.create({ ...LUNCH, transactionDate });
  await transactions.create({ ...LUNCH, currencyCode: 'USD' });
  await transactions.create({ ...LUNCH, type: 'income', categoryId: SALARY });
  const goal = await savings.create({
    name: 'Trip', currencyCode: 'PHP', accountId: bank.id, targetDate: null, plan: { targetMinor: 5_000 },
  });
  await savings.addEntry(goal.id, { type: 'contribution', amountMinor: 900, entryDate: '2026-01-15', note: null });
  assert.deepEqual(await spent(), [0, 0, 0]);

  await transactions.create({ ...LUNCH, amountMinor: 1, transactionDate: '2026-01-01' });
  await transactions.create({ ...LUNCH, amountMinor: 20, transactionDate: '2026-01-31', accountId: bank.id });
  assert.deepEqual(await spent(), [21, 21, 0]);
});

test('every change to a transaction shows up in the budget', async () => {
  const { transactions, spent } = await setupJanuary();
  const { id } = await transactions.create(LUNCH);
  assert.deepEqual(await spent(), [1_000, 1_000, 0]);
  const changes: [string, Partial<TransactionInput>, number[]][] = [
    ['amount', { amountMinor: 700 }, [700, 700, 0]],
    ['category', { categoryId: TRANSPORT }, [1_000, 0, 1_000]],
    ['date out of the period', { transactionDate: '2026-02-01' }, [0, 0, 0]],
    ['date within the period', { transactionDate: '2026-01-31' }, [1_000, 1_000, 0]],
    ['type', { type: 'income', categoryId: SALARY }, [0, 0, 0]],
    ['currency', { currencyCode: 'USD' }, [0, 0, 0]],
    ['nothing', {}, [1_000, 1_000, 0]],
  ];
  for (const [name, change, expected] of changes) {
    await transactions.update(id, { ...LUNCH, ...change });
    assert.deepEqual(await spent(), expected, name);
  }
  await transactions.delete(id);
  assert.deepEqual(await spent(), [0, 0, 0]);
});

test('a budget agrees with the totals and the transaction list for the same period', async () => {
  const { budgets, reports, transactions } = await setupJanuary();
  for (const amountMinor of [1, 22, 333]) await transactions.create({ ...LUNCH, amountMinor });
  await transactions.create({ ...LUNCH, currencyCode: 'USD' });
  const filter = { from: JANUARY.startDate, to: JANUARY.endDate, currencyCode: 'PHP' };
  const [budget] = await budgets.list();
  assert.equal(budget?.spentMinor, (await reports.totals(filter))[0]?.expenseMinor);
  const listed = await transactions.list({ ...filter, type: 'expense' });
  assert.equal(budget?.spentMinor, listed.reduce((sum, { amountMinor }) => sum + amountMinor, 0));
});

test('budgets are listed newest period first', async () => {
  const { budgets } = await setup();
  await budgets.create(JANUARY);
  await budgets.create({ ...JANUARY, startDate: '2026-03-01', endDate: '2026-03-31' });
  await budgets.create({ ...JANUARY, startDate: '2026-02-01', endDate: '2026-02-28' });
  assert.deepEqual((await budgets.list()).map((b) => b.startDate), ['2026-03-01', '2026-02-01', '2026-01-01']);
});

const refused: [string, Partial<BudgetInput>, string[]][] = [
  ['a zero limit', { limitMinor: 0 }, ['limitMinor']],
  ['a fractional limit', { limitMinor: 1.5 }, ['limitMinor']],
  ['an unsupported currency', { currencyCode: 'ZZZ' }, ['currencyCode']],
  ['an impossible start date', { startDate: '2026-02-30' }, ['startDate']],
  ['an impossible end date', { endDate: 'later' }, ['endDate']],
  ['an end before the start', { endDate: '2025-12-31' }, ['endDate']],
];
for (const [name, overrides, fields] of refused) {
  test(`a budget with ${name} is refused`, async () => {
    const { budgets } = await setup();
    await refusesFields(budgets.create({ ...JANUARY, ...overrides }), ...fields);
    assert.deepEqual(await budgets.list(), []);
  });
}

test('there is one budget per period and currency', async () => {
  const { budgets } = await setup();
  const january = await budgets.create(JANUARY);
  await refusesFields(budgets.create(JANUARY), 'startDate');
  await budgets.create({ ...JANUARY, currencyCode: 'USD' });
  const february = await budgets.create({ ...JANUARY, startDate: '2026-02-01', endDate: '2026-02-28' });
  await refusesFields(budgets.update(february.id, JANUARY), 'startDate');
  await budgets.update(january.id, JANUARY);
});

test('the period and limit can be edited, which counts spending again', async () => {
  const { budgets, transactions, budget, spent } = await setupJanuary();
  await transactions.create({ ...LUNCH, transactionDate: '2026-02-10' });
  const changed = await budgets.update(budget.id, { startDate: '2026-02-01', endDate: '2026-02-28', limitMinor: 5_000 });
  assert.deepEqual([changed.startDate, changed.limitMinor, changed.currencyCode], ['2026-02-01', 5_000, 'PHP']);
  assert.deepEqual(await spent(), [1_000, 1_000, 0]);
  await assert.rejects(budgets.update('nope', JANUARY), /no longer exists/);
});

test('category limits cannot add up to more than the overall limit', async () => {
  const { budgets, budget } = await setupJanuary();
  const food = { categoryId: FOOD, limitMinor: 8_000 };
  await budgets.allocate(budget.id, [food, { categoryId: TRANSPORT, limitMinor: 2_000 }]);
  await refusesFields(budgets.allocate(budget.id, [food, { categoryId: TRANSPORT, limitMinor: 2_001 }]), 'categories');
  await refusesFields(budgets.update(budget.id, { ...JANUARY, limitMinor: 9_999 }), 'limitMinor');
  assert.equal((await budgets.list())[0]?.allocatedMinor, 10_000);
});

test('allocating replaces the previous category limits', async () => {
  const { budgets, budget } = await setupJanuary();
  await budgets.allocate(budget.id, [{ categoryId: TRANSPORT, limitMinor: 500 }]);
  assert.deepEqual((await budgets.list())[0]?.categories.map((c) => [c.name, c.limitMinor]), [['Transport', 500]]);
  await budgets.allocate(budget.id, []);
  assert.deepEqual((await budgets.list())[0]?.categories, []);
});

test('category limits need open expense categories, each once, with an amount', async () => {
  const { budgets, budget, categories } = await setupJanuary();
  await categories.setArchived('builtin-expense-health', true);
  for (const limits of [
    [{ categoryId: SALARY, limitMinor: 1 }],
    [{ categoryId: 'nope', limitMinor: 1 }],
    [{ categoryId: 'builtin-expense-health', limitMinor: 1 }],
    [{ categoryId: FOOD, limitMinor: 0 }],
    [{ categoryId: FOOD, limitMinor: 1 }, { categoryId: FOOD, limitMinor: 1 }],
  ]) {
    await refusesFields(budgets.allocate(budget.id, limits), 'categories');
  }
  assert.equal((await budgets.list())[0]?.allocatedMinor, 5_000);
});

test('a refused allocation while creating leaves no budget behind', async () => {
  const { budgets } = await setup();
  await refusesFields(budgets.create(JANUARY, [{ categoryId: FOOD, limitMinor: 10_001 }]), 'categories');
  assert.deepEqual(await budgets.list(), []);
});

test('a category in a budget can be archived and renamed but not deleted', async () => {
  const { budgets, categories, transactions } = await setup();
  const pets = await categories.create({ name: 'Pets', type: 'expense' });
  const limits = [{ categoryId: pets.id, limitMinor: 100 }];
  const budget = await budgets.create(JANUARY, limits);
  await assert.rejects(categories.delete(pets.id), /budget/);
  await transactions.create({ ...LUNCH, amountMinor: 30, categoryId: pets.id });
  await categories.rename(pets.id, 'Dog');
  await categories.setArchived(pets.id, true);
  assert.deepEqual((await budgets.list())[0]?.categories, [
    { categoryId: pets.id, name: 'Dog', isArchived: true, limitMinor: 100, spentMinor: 30, remainingMinor: 70 },
  ]);
  // It stays allowed where it already is.
  await budgets.allocate(budget.id, limits);
});

test('deleting a budget keeps its transactions and frees its categories', async () => {
  const { db, budgets, budget, transactions } = await setupJanuary();
  await transactions.create(LUNCH);
  await budgets.delete(budget.id);
  assert.deepEqual(await budgets.list(), []);
  assert.deepEqual(await db.getAll('SELECT * FROM budget_categories'), []);
  assert.equal((await transactions.list()).length, 1);
  await assert.rejects(budgets.delete(budget.id), /no longer exists/);
});

test('changing the month start day leaves existing budgets as they are', async () => {
  const { budgets, settings, budget } = await setupJanuary();
  await settings.setPeriodRules({ monthStartDay: 15, firstDayOfWeek: 0 });
  assert.deepEqual(await budgets.list(), [budget]);
});

test('the limits to copy come from the latest earlier budget in the same currency', async () => {
  const { budgets, categories } = await setupJanuary();
  await budgets.create({ ...JANUARY, startDate: '2025-12-01', endDate: '2025-12-31', limitMinor: 1 });
  await budgets.create({ ...JANUARY, startDate: '2026-03-01', endDate: '2026-03-31', limitMinor: 2 });
  await budgets.create({ ...JANUARY, startDate: '2026-01-20', currencyCode: 'USD', limitMinor: 3 });
  await categories.setArchived(TRANSPORT, true);
  const list = await budgets.list();
  const february = { startDate: '2026-02-01', endDate: '2026-02-28' };
  assert.deepEqual(limitsToCopy(list, 'PHP', february), {
    startDate: '2026-01-01', endDate: '2026-01-31', limitMinor: 10_000,
    // Archived categories cannot be chosen for a new budget.
    categories: [{ categoryId: FOOD, limitMinor: 3_000 }],
  });
  assert.equal(limitsToCopy(list, 'PHP', { startDate: '2025-12-01', endDate: '2025-12-31' }), null);
  assert.equal(limitsToCopy(list, 'JPY', february), null);
});

test('limits are copied only from a period of similar length', async () => {
  const { budgets } = await setupJanuary();
  await budgets.create({ ...JANUARY, startDate: '2026-01-01', endDate: '2026-01-07', limitMinor: 1 });
  await budgets.create({ ...JANUARY, startDate: '2026-01-19', endDate: '2026-01-25', limitMinor: 2 });
  await budgets.create({ ...JANUARY, startDate: '2025-10-01', endDate: '2025-12-31', limitMinor: 3 });
  const list = await budgets.list();
  const copied = (startDate: string, endDate: string) => limitsToCopy(list, 'PHP', { startDate, endDate })?.limitMinor;
  assert.equal(copied('2026-02-01', '2026-02-28'), 10_000);
  assert.equal(copied('2026-01-26', '2026-02-01'), 2);
  assert.equal(copied('2026-01-01', '2026-03-31'), 3);
  assert.equal(copied('2026-01-01', '2026-12-31'), undefined);
  assert.equal(copied('2026-02-01', '2026-02-'), undefined);
});

test('the schema accepts only expense categories and one budget per period', async () => {
  const { db, budget } = await setupJanuary();
  const add = (categoryId: string, type: string) =>
    db.run('INSERT INTO budget_categories (budget_id, category_id, category_type, limit_minor) VALUES (?, ?, ?, 1)', [
      budget.id, categoryId, type,
    ]);
  await assert.rejects(add(SALARY, 'expense'), /FOREIGN KEY/);
  await assert.rejects(add(SALARY, 'income'), /CHECK/);
  await assert.rejects(
    db.run(`INSERT INTO budgets SELECT 'copy', currency_code, start_date, end_date, limit_minor, created_at, updated_at
            FROM budgets`),
    /UNIQUE/,
  );
});

test('upgrading a version 5 database keeps its data', async () => {
  const db = createDatabase(openNodeConnection());
  await db.exec('PRAGMA foreign_keys = ON');
  await migrate(db, migrations.slice(0, 5));
  const kept = await createTransactionsRepository(db).create(LUNCH);
  await migrate(db, migrations);
  assert.deepEqual(await createTransactionsRepository(db).list(), [kept]);
  assert.deepEqual(await createBudgetsRepository(db).list(), []);
});
