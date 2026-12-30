import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { initializeDatabase } from '../src/db/initialize.ts';
import { ValidationError } from '../src/domain/errors.ts';
import type { TransactionInput } from '../src/domain/transaction-input.ts';
import { createCategoriesRepository } from '../src/repositories/categories.ts';
import { createTransactionsRepository } from '../src/repositories/transactions.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

const T0 = '2026-01-15T08:00:00.000Z';
const T1 = '2026-01-16T09:00:00.000Z';

const LUNCH: TransactionInput = {
  amountMinor: 1050,
  type: 'expense',
  currencyCode: 'PHP',
  transactionDate: '2026-01-15',
  categoryId: 'food',
  accountId: 'cash',
  note: 'Lunch',
};

async function setup() {
  const db = await initializeDatabase(openNodeConnection());
  for (const [id, type, archived] of [
    ['food', 'expense', 0],
    ['travel', 'expense', 0],
    ['old', 'expense', 1],
    ['salary', 'income', 0],
  ] as const) {
    await db.run(
      'INSERT INTO categories (id, name, type, is_archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, id, type, archived, T0, T0],
    );
  }
  for (const [id, archived] of [['cash', 0], ['closed', 1]] as const) {
    await db.run(
      `INSERT INTO accounts (id, name, account_type, currency_code, is_archived, created_at, updated_at)
       VALUES (?, ?, 'cash', 'PHP', ?, ?, ?)`,
      [id, id, archived, T0, T0],
    );
  }
  let time = T0;
  const transactions = createTransactionsRepository(db, () => new Date(time));
  return { db, transactions, setTime: (value: string) => (time = value) };
}

/** Asserts that `promise` is refused with a problem reported on exactly these fields. */
const refusesFields = (promise: Promise<unknown>, ...fields: string[]) =>
  assert.rejects(promise, (error) => {
    assert.ok(error instanceof ValidationError, String(error));
    assert.deepEqual(error.issues.map((issue) => issue.field).sort(), fields.sort());
    return true;
  });

test('a created transaction can be read back in full', async () => {
  const { transactions } = await setup();
  const created = await transactions.create(LUNCH);
  assert.ok(created.id);
  assert.deepEqual(created, { ...LUNCH, id: created.id, createdAt: T0, updatedAt: T0 });
  assert.deepEqual(await transactions.getById(created.id), created);
});

test('account and note are optional and a blank note is stored as none', async () => {
  const { transactions } = await setup();
  const { accountId: _a, note: _n, ...required } = LUNCH;
  const created = await transactions.create(required);
  assert.equal(created.accountId, null);
  assert.equal(created.note, null);
  assert.equal((await transactions.create({ ...LUNCH, note: '   ' })).note, null);
});

test('SQL in a note is stored as plain text', async () => {
  const { transactions } = await setup();
  const note = "'); DROP TABLE transactions; --";
  assert.equal((await transactions.create({ ...LUNCH, note })).note, note);
  assert.equal((await transactions.list()).length, 1);
});

test('an unknown id reads as null', async () => {
  assert.equal(await (await setup()).transactions.getById('nope'), null);
});

test('transactions are listed by date, then most recently added', async () => {
  const { transactions, setTime } = await setup();
  const add = async (note: string, transactionDate: string) => transactions.create({ ...LUNCH, note, transactionDate });
  await add('newest date', '2026-01-20');
  await add('same day, first', '2026-01-10');
  await add('same day, same instant', '2026-01-10');
  setTime(T1);
  await add('same day, later', '2026-01-10');
  await add('oldest date', '2026-01-01');
  assert.deepEqual((await transactions.list()).map((t) => t.note), [
    'newest date', 'same day, later', 'same day, same instant', 'same day, first', 'oldest date',
  ]);
});

test('an update replaces the fields and keeps id and creation time', async () => {
  const { transactions, setTime } = await setup();
  const { id } = await transactions.create(LUNCH);
  setTime(T1);
  const changed: TransactionInput = {
    amountMinor: 5000, type: 'income', currencyCode: 'USD', transactionDate: '2026-01-16',
    categoryId: 'salary', accountId: null, note: null,
  };
  const updated = await transactions.update(id, changed);
  assert.deepEqual(updated, { ...changed, id, createdAt: T0, updatedAt: T1 });
  assert.deepEqual(await transactions.list(), [updated]);
});

test('a refused update leaves the transaction unchanged', async () => {
  const { transactions } = await setup();
  const created = await transactions.create(LUNCH);
  await refusesFields(transactions.update(created.id, { ...LUNCH, amountMinor: 1, categoryId: 'salary' }), 'categoryId');
  assert.deepEqual(await transactions.getById(created.id), created);
});

test('delete removes only the chosen transaction', async () => {
  const { transactions } = await setup();
  const kept = await transactions.create(LUNCH);
  const removed = await transactions.create(LUNCH);
  await transactions.delete(removed.id);
  assert.deepEqual(await transactions.list(), [kept]);
});

test('updating or deleting a missing transaction is an error', async () => {
  const { transactions } = await setup();
  await assert.rejects(transactions.update('nope', LUNCH), /no longer exists/);
  await assert.rejects(transactions.delete('nope'), /no longer exists/);
});

const refused: [string, Partial<Record<keyof TransactionInput, unknown>>, string[]][] = [
  ['a fractional amount', { amountMinor: 10.5 }, ['amountMinor']],
  ['a zero amount', { amountMinor: 0 }, ['amountMinor']],
  ['a negative amount', { amountMinor: -1 }, ['amountMinor']],
  ['an amount beyond exact integers', { amountMinor: 2 ** 53 }, ['amountMinor']],
  ['an unknown type', { type: 'transfer' }, ['type']],
  ['an unsupported currency', { currencyCode: 'ZZZ', accountId: null }, ['currencyCode']],
  ['an impossible date', { transactionDate: '2026-02-30' }, ['transactionDate']],
  ['a missing category', { categoryId: 'nope' }, ['categoryId']],
  ['a category of the other type', { categoryId: 'salary' }, ['categoryId']],
  ['an archived category', { categoryId: 'old' }, ['categoryId']],
  ['a missing account', { accountId: 'nope' }, ['accountId']],
  ['an archived account', { accountId: 'closed' }, ['accountId']],
  ['a currency that differs from the account', { currencyCode: 'USD' }, ['accountId']],
  ['several problems at once', { amountMinor: 0, transactionDate: 'today' }, ['amountMinor', 'transactionDate']],
  ['a bad category and a bad account together', { categoryId: 'nope', accountId: 'nope' }, ['categoryId', 'accountId']],
];
for (const [name, overrides, fields] of refused) {
  test(`create refuses ${name}`, async () => {
    const { transactions } = await setup();
    await refusesFields(transactions.create({ ...LUNCH, ...overrides } as TransactionInput), ...fields);
    assert.deepEqual(await transactions.list(), []);
  });
}

test('a transaction keeps its category and account after they are archived', async () => {
  const { db, transactions } = await setup();
  const { id } = await transactions.create(LUNCH);
  await db.run("UPDATE categories SET is_archived = 1 WHERE id IN ('food', 'travel')");
  await db.run("UPDATE accounts SET is_archived = 1 WHERE id = 'cash'");
  assert.equal((await transactions.update(id, { ...LUNCH, amountMinor: 2000 })).amountMinor, 2000);
  await refusesFields(transactions.update(id, { ...LUNCH, categoryId: 'travel' }), 'categoryId');
});

test('transactions survive closing and reopening the database file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'budget-test-'));
  try {
    const path = join(dir, 'test.db');
    const first = openNodeConnection(path);
    const firstDb = await initializeDatabase(first);
    const [category] = await createCategoriesRepository(firstDb).listActive('expense');
    assert.ok(category);
    const created = await createTransactionsRepository(firstDb).create({
      ...LUNCH, categoryId: category.id, accountId: null,
    });
    first.close();
    const second = openNodeConnection(path);
    const reopened = await createTransactionsRepository(await initializeDatabase(second)).list();
    second.close();
    assert.deepEqual(reopened, [created]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
