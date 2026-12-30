import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createDatabase } from '../src/db/database.ts';
import { initializeDatabase } from '../src/db/initialize.ts';
import { migrate } from '../src/db/migrate.ts';
import { migrations } from '../src/db/migrations.ts';
import { ValidationError } from '../src/domain/errors.ts';
import { createAccountsRepository } from '../src/repositories/accounts.ts';
import { createCategoriesRepository } from '../src/repositories/categories.ts';
import { createRecurringRepository, type RecurringInput } from '../src/repositories/recurring.ts';
import { createTransactionsRepository } from '../src/repositories/transactions.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

const FOOD = 'builtin-expense-food';
const RENT: RecurringInput = {
  amountMinor: 500_000, type: 'expense', currencyCode: 'PHP', categoryId: 'builtin-expense-housing',
  accountId: null, note: 'Rent', frequency: 'monthly', startDate: '2026-01-31', endDate: null,
};

async function setup() {
  const db = await initializeDatabase(openNodeConnection());
  let today = new Date(2026, 0, 15, 12);
  const recurring = createRecurringRepository(db, () => today);
  const transactions = createTransactionsRepository(db);
  const dates = async () => (await transactions.list()).map((t) => t.transactionDate).reverse();
  return {
    db, recurring, transactions, dates,
    accounts: createAccountsRepository(db),
    categories: createCategoriesRepository(db),
    setToday: (year: number, month: number, day: number) => (today = new Date(year, month - 1, day, 12)),
  };
}

const refusesFields = (promise: Promise<unknown>, ...fields: string[]) =>
  assert.rejects(promise, (error) => {
    assert.ok(error instanceof ValidationError, String(error));
    assert.deepEqual(error.issues.map((issue) => issue.field).sort(), fields.sort());
    return true;
  });

test('a recurring transaction is listed with its next date', async () => {
  const { recurring } = await setup();
  const created = await recurring.create(RENT);
  assert.deepEqual(await recurring.list(), [created]);
  assert.equal(created.nextDate, '2026-01-31');
  assert.equal(created.amountMinor, 500_000);
  assert.equal(created.note, 'Rent');
});

test('nothing is added before the start date', async () => {
  const { recurring, dates } = await setup();
  await recurring.create(RENT);
  assert.equal(await recurring.addDue(), 0);
  assert.deepEqual(await dates(), []);
});

test('an entry due today is added once with all its details', async () => {
  const { recurring, transactions, setToday } = await setup();
  await recurring.create(RENT);
  setToday(2026, 1, 31);
  assert.equal(await recurring.addDue(), 1);
  assert.equal(await recurring.addDue(), 0);
  const [entry, ...others] = await transactions.list();
  assert.deepEqual(others, []);
  assert.ok(entry);
  const { id: _id, createdAt: _c, updatedAt: _u, ...details } = entry;
  assert.deepEqual(details, {
    amountMinor: 500_000, type: 'expense', currencyCode: 'PHP', categoryId: 'builtin-expense-housing',
    accountId: null, note: 'Rent', transactionDate: '2026-01-31',
  });
  assert.equal((await recurring.list())[0]?.nextDate, '2026-02-28');
});

test('entries missed while the app was closed are all added', async () => {
  const { recurring, dates, setToday } = await setup();
  await recurring.create(RENT);
  setToday(2026, 4, 29);
  assert.equal(await recurring.addDue(), 3);
  assert.deepEqual(await dates(), ['2026-01-31', '2026-02-28', '2026-03-31']);
});

test('overlapping runs do not add an entry twice', async () => {
  const { recurring, dates, setToday } = await setup();
  await recurring.create(RENT);
  setToday(2026, 2, 28);
  const added = await Promise.all([recurring.addDue(), recurring.addDue()]);
  assert.deepEqual(added.sort(), [0, 2]);
  assert.equal((await dates()).length, 2);
});

test('a deleted entry does not come back', async () => {
  const { recurring, transactions, dates, setToday } = await setup();
  await recurring.create(RENT);
  setToday(2026, 1, 31);
  await recurring.addDue();
  const [entry] = await transactions.list();
  assert.ok(entry);
  await transactions.delete(entry.id);
  await recurring.addDue();
  assert.deepEqual(await dates(), []);
});

test('the end date is included and nothing follows it', async () => {
  const { recurring, dates, setToday } = await setup();
  await recurring.create({ ...RENT, endDate: '2026-02-28' });
  setToday(2026, 12, 31);
  assert.equal(await recurring.addDue(), 2);
  assert.deepEqual(await dates(), ['2026-01-31', '2026-02-28']);
  assert.equal((await recurring.list())[0]?.nextDate, null);
});

test('stopping keeps the transactions already added', async () => {
  const { recurring, dates, setToday } = await setup();
  const { id } = await recurring.create(RENT);
  setToday(2026, 1, 31);
  await recurring.addDue();
  await recurring.delete(id);
  setToday(2026, 6, 1);
  await recurring.addDue();
  assert.deepEqual(await recurring.list(), []);
  assert.deepEqual(await dates(), ['2026-01-31']);
  await assert.rejects(recurring.delete(id), /no longer exists/);
});

const refused: [string, Partial<Record<keyof RecurringInput, unknown>>, string[]][] = [
  ['a zero amount', { amountMinor: 0 }, ['amountMinor']],
  ['a category of the other type', { categoryId: 'builtin-income-salary' }, ['categoryId']],
  ['an unknown frequency', { frequency: 'hourly' }, ['frequency']],
  ['an impossible start date', { startDate: '2026-02-30' }, ['startDate']],
  ['an impossible end date', { endDate: 'later' }, ['endDate']],
  ['an end before the start', { endDate: '2026-01-30' }, ['endDate']],
  // A mistyped year must not silently add years of transactions.
  ['a start more than a year ago', { startDate: '2025-01-14' }, ['startDate']],
];
for (const [name, overrides, fields] of refused) {
  test(`create refuses ${name}`, async () => {
    const { recurring } = await setup();
    await refusesFields(recurring.create({ ...RENT, ...overrides } as RecurringInput), ...fields);
    assert.deepEqual(await recurring.list(), []);
  });
}

test('a start exactly one year ago is allowed', async () => {
  const { recurring } = await setup();
  assert.equal((await recurring.create({ ...RENT, startDate: '2025-01-15' })).nextDate, '2025-01-15');
});

test('a category or account used by a recurring transaction cannot be archived or deleted', async () => {
  const { recurring, accounts, categories } = await setup();
  const category = await categories.create({ name: 'Gym', type: 'expense' });
  const account = await accounts.create({ name: 'Bank', accountType: 'bank', currencyCode: 'PHP', openingBalanceMinor: 0 });
  const { id } = await recurring.create({ ...RENT, categoryId: category.id, accountId: account.id });
  for (const attempt of [
    () => categories.setArchived(category.id, true),
    () => categories.delete(category.id),
    () => accounts.setArchived(account.id, true),
    () => accounts.delete(account.id),
  ]) {
    await assert.rejects(attempt, /recurring/i);
  }
  await refusesFields(
    accounts.update(account.id, { name: 'Bank', accountType: 'bank', currencyCode: 'USD', openingBalanceMinor: 0 }),
    'currencyCode',
  );
  await recurring.delete(id);
  await categories.delete(category.id);
  await accounts.delete(account.id);
});

test('upgrading a version 2 database keeps its transactions', async () => {
  const db = createDatabase(openNodeConnection());
  await db.exec('PRAGMA foreign_keys = ON');
  await migrate(db, migrations.slice(0, 2));
  const kept = await createTransactionsRepository(db).create({
    amountMinor: 1, type: 'expense', currencyCode: 'PHP', transactionDate: '2026-01-01', categoryId: FOOD,
  });
  await migrate(db, migrations);
  assert.deepEqual(await createTransactionsRepository(db).list(), [kept]);
  assert.deepEqual(await createRecurringRepository(db).list(), []);
});
