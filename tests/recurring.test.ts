import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createDatabase } from '../src/db/database.ts';
import { initializeDatabase } from '../src/db/initialize.ts';
import { migrate } from '../src/db/migrate.ts';
import { migrations } from '../src/db/migrations.ts';
import { ValidationError } from '../src/domain/errors.ts';
import { editedNextDate } from '../src/domain/recurrence.ts';
import { createAccountsRepository } from '../src/repositories/accounts.ts';
import { createCategoriesRepository } from '../src/repositories/categories.ts';
import { createRecurringRepository, type RecurringChanges, type RecurringInput } from '../src/repositories/recurring.ts';
import { createTransactionsRepository } from '../src/repositories/transactions.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

const FOOD = 'builtin-expense-food';
const RENT: RecurringInput = {
  amountMinor: 500_000, type: 'expense', currencyCode: 'PHP', categoryId: 'builtin-expense-housing',
  accountId: null, note: 'Rent', frequency: 'monthly', startDate: '2026-01-31', endDate: null,
};

/** What saving the edit form without changing anything sends. */
const unchanged = ({ amountMinor, type, currencyCode, categoryId, accountId, note, frequency, endDate, nextDate }: RecurringChanges) =>
  ({ amountMinor, type, currencyCode, categoryId, accountId, note, frequency, endDate, nextDate });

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

test('a work-day transaction is not added on a weekend', async () => {
  const { recurring, dates, setToday } = await setup();
  // 17 January 2026 is a Saturday.
  const created = await recurring.create({ ...RENT, frequency: 'workday', startDate: '2026-01-17' });
  assert.equal(created.nextDate, '2026-01-19');
  setToday(2026, 1, 18);
  assert.equal(await recurring.addDue(), 0);
  setToday(2026, 1, 26);
  assert.equal(await recurring.addDue(), 6);
  assert.deepEqual(await dates(), ['2026-01-19', '2026-01-20', '2026-01-21', '2026-01-22', '2026-01-23', '2026-01-26']);
});

test('a schedule without a single date is refused', async () => {
  const { recurring } = await setup();
  const weekend = { startDate: '2026-01-17', endDate: '2026-01-18' };
  await refusesFields(recurring.create({ ...RENT, ...weekend, frequency: 'workday' }), 'endDate');
});

test('editing the details changes only what is added later', async () => {
  const { recurring, transactions, accounts, setToday } = await setup();
  const bank = await accounts.create({ name: 'Bank', accountType: 'bank', currencyCode: 'USD', openingBalanceMinor: 0 });
  const created = await recurring.create(RENT);
  setToday(2026, 1, 31);
  await recurring.addDue();
  const past = await transactions.list();
  const [current] = await recurring.list();
  assert.ok(current);
  const details = {
    amountMinor: 600_000, currencyCode: 'USD', categoryId: FOOD, accountId: bank.id, note: ' New rent ',
  };
  const updated = await recurring.update(created.id, { ...unchanged(current), ...details });
  assert.deepEqual(await recurring.list(), [updated]);
  assert.equal(updated.nextDate, '2026-02-28');
  assert.deepEqual(await transactions.list(), past);

  setToday(2026, 3, 31);
  assert.equal(await recurring.addDue(), 2);
  const [latest] = await transactions.list();
  assert.deepEqual(
    [latest?.transactionDate, latest?.amountMinor, latest?.currencyCode, latest?.categoryId, latest?.accountId, latest?.note],
    // Still counted from the 31st, not from the 28th.
    ['2026-03-31', 600_000, 'USD', FOOD, bank.id, 'New rent'],
  );
});

test('entries already due are added with the old details before an edit', async () => {
  const { recurring, transactions, setToday } = await setup();
  const created = await recurring.create(RENT);
  setToday(2026, 2, 28);
  await recurring.update(created.id, { ...unchanged(created), nextDate: null, amountMinor: 1 });
  assert.deepEqual((await transactions.list()).map((t) => t.amountMinor), [500_000, 500_000]);
  assert.equal(await recurring.addDue(), 0);
});

test('an edit form left open past its next date can still be saved', async () => {
  const { recurring, transactions, setToday } = await setup();
  const opened = await recurring.create(RENT);
  setToday(2026, 2, 1);
  await recurring.addDue();
  const nextDate = editedNextDate('2026-01-31', opened, 'monthly');
  const updated = await recurring.update(opened.id, { ...unchanged(opened), nextDate, amountMinor: 1 });
  assert.deepEqual([updated.nextDate, updated.amountMinor], ['2026-02-28', 1]);
  assert.equal((await transactions.list()).length, 1);
});

test('only a changed date or frequency starts a new pattern', () => {
  const opened = { nextDate: '2026-02-28', frequency: 'monthly' } as const;
  assert.equal(editedNextDate(' 2026-02-28 ', opened, 'monthly'), null);
  assert.equal(editedNextDate('', opened, 'monthly'), null);
  assert.equal(editedNextDate(' 2026-03-01', opened, 'monthly'), '2026-03-01');
  assert.equal(editedNextDate('2026-02-28', opened, 'weekly'), '2026-02-28');
  assert.equal(editedNextDate('', { ...opened, nextDate: null }, 'monthly'), null);
});

test('one whose next date was moved says how to stop it sooner', async () => {
  const { recurring, setToday } = await setup();
  const { id } = await recurring.create(RENT);
  setToday(2026, 1, 31);
  await recurring.addDue();
  const [current] = await recurring.list();
  assert.ok(current);
  const moved = await recurring.update(id, { ...unchanged(current), nextDate: '2026-02-15' });
  await assert.rejects(recurring.update(id, { ...unchanged(moved), endDate: '2026-01-31' }), /delete it/i);
});

test('a new schedule continues from the chosen date without repeating or skipping', async () => {
  const { recurring, dates, setToday } = await setup();
  const { id } = await recurring.create(RENT);
  setToday(2026, 1, 31);
  await recurring.addDue();
  const [current] = await recurring.list();
  assert.ok(current);
  const updated = await recurring.update(id, { ...unchanged(current), frequency: 'weekly', nextDate: '2026-02-03' });
  assert.equal(updated.nextDate, '2026-02-03');
  assert.equal(await recurring.addDue(), 0);
  setToday(2026, 2, 17);
  assert.equal(await recurring.addDue(), 3);
  assert.deepEqual(await dates(), ['2026-01-31', '2026-02-03', '2026-02-10', '2026-02-17']);
});

test('a new schedule must start after today and needs a date', async () => {
  const { recurring, setToday } = await setup();
  const { id } = await recurring.create(RENT);
  setToday(2026, 1, 31);
  await recurring.addDue();
  const [current] = await recurring.list();
  assert.ok(current);
  for (const nextDate of ['2026-01-31', '2026-01-01', '2026-02-30']) {
    await refusesFields(recurring.update(id, { ...unchanged(current), nextDate }), 'nextDate');
  }
  await refusesFields(recurring.update(id, { ...unchanged(current), frequency: 'daily', nextDate: null }), 'nextDate');
  await refusesFields(recurring.update(id, { ...unchanged(current), nextDate: '2026-02-05', endDate: '2026-02-04' }), 'endDate');
  assert.deepEqual(await recurring.list(), [current]);
});

test('a date already added cannot come again after travelling to an earlier time zone', async () => {
  const { recurring, setToday } = await setup();
  const { id } = await recurring.create(RENT);
  setToday(2026, 1, 31);
  await recurring.addDue();
  const [current] = await recurring.list();
  assert.ok(current);
  setToday(2026, 1, 30);
  await refusesFields(recurring.update(id, { ...unchanged(current), frequency: 'daily', nextDate: '2026-01-31' }), 'nextDate');
});

test('one that started more than a year ago can still be edited', async () => {
  const { recurring, setToday } = await setup();
  const { id } = await recurring.create(RENT);
  setToday(2028, 6, 1);
  await recurring.addDue();
  const [current] = await recurring.list();
  assert.ok(current);
  const updated = await recurring.update(id, { ...unchanged(current), amountMinor: 1 });
  assert.equal(updated.nextDate, '2028-06-30');
});

test('the end date can be moved, and one that has ended continues after today', async () => {
  const { recurring, dates, setToday } = await setup();
  const { id } = await recurring.create({ ...RENT, endDate: '2026-02-28' });
  setToday(2026, 6, 15);
  await recurring.addDue();
  const [ended] = await recurring.list();
  assert.ok(ended);
  assert.equal(ended.nextDate, null);
  // The months in between are not filled in: an edit only affects the future.
  const continued = await recurring.update(id, { ...unchanged(ended), endDate: null });
  assert.equal(continued.nextDate, '2026-06-30');
  assert.equal(await recurring.addDue(), 0);
  setToday(2026, 7, 31);
  await recurring.addDue();
  assert.deepEqual(await dates(), ['2026-01-31', '2026-02-28', '2026-06-30', '2026-07-31']);
  const stopped = await recurring.update(id, { ...unchanged(continued), nextDate: null, endDate: '2026-07-31' });
  assert.equal(stopped.nextDate, null);
});

const refusedChanges: [string, Partial<Record<keyof RecurringChanges, unknown>>, string[]][] = [
  ['a zero amount', { amountMinor: 0 }, ['amountMinor']],
  ['a category of the other type', { categoryId: 'builtin-income-salary' }, ['categoryId']],
  ['an unknown frequency', { frequency: 'hourly' }, ['frequency']],
  ['an impossible end date', { endDate: 'later' }, ['endDate']],
];
for (const [name, overrides, fields] of refusedChanges) {
  test(`update refuses ${name}`, async () => {
    const { recurring } = await setup();
    const created = await recurring.create(RENT);
    await refusesFields(recurring.update(created.id, { ...unchanged(created), ...overrides } as RecurringChanges), ...fields);
    assert.deepEqual(await recurring.list(), [created]);
  });
}

test('updating a deleted one is an error', async () => {
  const { recurring } = await setup();
  const created = await recurring.create(RENT);
  await recurring.delete(created.id);
  await assert.rejects(recurring.update(created.id, unchanged(created)), /no longer exists/);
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

test('upgrading a version 6 database keeps recurring transactions, their order and their protection', async () => {
  const db = createDatabase(openNodeConnection());
  await db.exec('PRAGMA foreign_keys = ON');
  await migrate(db, migrations.slice(0, 6));
  const now = () => new Date(2026, 0, 31, 12);
  const recurring = createRecurringRepository(db, now);
  for (const note of ['b', 'a', 'c']) await recurring.create({ ...RENT, note });
  await recurring.addDue();
  const before = await recurring.list();
  await migrate(db, migrations);
  assert.deepEqual(await recurring.list(), before);
  assert.equal(await recurring.addDue(), 0);
  await assert.rejects(db.run("DELETE FROM categories WHERE id = 'builtin-expense-housing'"), /FOREIGN KEY/);
  assert.equal((await recurring.create({ ...RENT, frequency: 'workday' })).frequency, 'workday');
  const indexes = await db.getAll<{ name: string }>(
    "SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'recurring_transactions' AND sql IS NOT NULL ORDER BY name",
  );
  assert.deepEqual(indexes.map(({ name }) => name), ['recurring_by_account', 'recurring_by_category']);
});

test('starting one adds the first transaction exactly once', async () => {
  const { recurring, dates } = await setup();
  const { recurring: started, added } = await recurring.start({ ...RENT, startDate: '2026-01-15' });
  assert.equal(added, 1);
  assert.equal(started.nextDate, '2026-02-15');
  assert.deepEqual(await recurring.list(), [started]);
  assert.equal(await recurring.addDue(), 0);
  assert.deepEqual(await dates(), ['2026-01-15']);
});

test('starting one with a later date adds nothing until that date', async () => {
  const { recurring, dates, setToday } = await setup();
  const { recurring: started, added } = await recurring.start(RENT);
  assert.equal(added, 0);
  assert.equal(started.nextDate, '2026-01-31');
  setToday(2026, 1, 31);
  assert.equal(await recurring.addDue(), 1);
  assert.deepEqual(await dates(), ['2026-01-31']);
});

test('starting one while due ones are being added adds nothing twice', async () => {
  const { recurring, dates } = await setup();
  await Promise.all([recurring.addDue(), recurring.start({ ...RENT, startDate: '2026-01-15' }), recurring.addDue()]);
  assert.deepEqual(await dates(), ['2026-01-15']);
});

test('if the first transaction cannot be added, nothing is saved', async () => {
  const { db, recurring, dates } = await setup();
  await db.exec(`CREATE TRIGGER fail BEFORE INSERT ON transactions BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
  await assert.rejects(recurring.start({ ...RENT, startDate: '2026-01-15' }), /disk full/);
  assert.deepEqual(await recurring.list(), []);
  assert.deepEqual(await dates(), []);
  await refusesFields(recurring.start({ ...RENT, amountMinor: 0 }), 'amountMinor');
});
