import assert from 'node:assert/strict';
import { test } from 'node:test';

import { initializeDatabase } from '../src/db/initialize.ts';
import type { TransactionFilter } from '../src/domain/transaction-filter.ts';
import type { TransactionType } from '../src/domain/types.ts';
import { createReportsRepository } from '../src/repositories/reports.ts';
import { createTransactionsRepository } from '../src/repositories/transactions.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

const FOOD = 'builtin-expense-food';
const TRANSPORT = 'builtin-expense-transport';
const SALARY = 'builtin-income-salary';

async function setup() {
  const db = await initializeDatabase(openNodeConnection());
  await db.run(
    `INSERT INTO accounts (id, name, account_type, currency_code, created_at, updated_at)
     VALUES ('pena', 'Peña Bank', 'bank', 'PHP', 'now', 'now')`,
  );
  await db.run(
    `INSERT INTO categories (id, name, type, is_archived, created_at, updated_at)
     VALUES ('school', 'Eskuwela ng Niño', 'expense', 1, 'now', 'now')`,
  );
  const transactions = createTransactionsRepository(db);
  const reports = createReportsRepository(db);
  const add = (note: string | null, date: string, amountMinor: number, categoryId = FOOD, currencyCode = 'PHP', accountId: string | null = null) => {
    const type: TransactionType = categoryId === SALARY ? 'income' : 'expense';
    return transactions.create({ note, transactionDate: date, amountMinor, type, categoryId, currencyCode, accountId });
  };
  const found = async (search: string, filter: TransactionFilter = {}) =>
    (await transactions.list({ ...filter, search })).map((t) => t.note ?? '-');
  return { db, transactions, reports, add, found };
}

test('search finds notes, category names and account names, in any case', async () => {
  const { add, found } = await setup();
  await add('Lunch with Ana', '2026-01-01', 100);
  await add('bus', '2026-01-02', 100, TRANSPORT);
  await add('rent', '2026-01-03', 100, 'builtin-expense-housing', 'PHP', 'pena');
  await add(null, '2026-01-04', 100, TRANSPORT);
  assert.deepEqual(await found('LUNCH'), ['Lunch with Ana']);
  assert.deepEqual(await found('transp'), ['-', 'bus']);
  assert.deepEqual(await found('bank'), ['rent']);
  assert.deepEqual(await found('nothing like this'), []);
});

test('ñ is found in either case, and also by typing n', async () => {
  const { db, add, found } = await setup();
  await add('PIÑA juice', '2026-01-01', 100);
  await add('pin\u0303a cake', '2026-01-02', 100); // The same letter stored as two characters.
  await add('pina', '2026-01-03', 100);
  assert.deepEqual(await found('piña'), ['pin\u0303a cake', 'PIÑA juice']);
  assert.deepEqual(await found('pina'), ['pina', 'pin\u0303a cake', 'PIÑA juice']);
  await add('account', '2026-01-04', 100, FOOD, 'PHP', 'pena');
  assert.deepEqual(await found('PEÑA'), ['account']);
  await db.run(`UPDATE transactions SET category_id = 'school' WHERE note = 'pina'`);
  assert.deepEqual(await found('NIÑO'), ['pina']);
});

test('a blank search matches everything and spaces around it are ignored', async () => {
  const { add, found } = await setup();
  await add('lunch', '2026-01-01', 100);
  assert.deepEqual(await found('  '), ['lunch']);
  assert.deepEqual(await found(' lunch '), ['lunch']);
});

test('special characters in a search are plain text', async () => {
  const { add, found } = await setup();
  await add('50% off', '2026-01-01', 100);
  await add('it\'s "here" [x]*', '2026-01-02', 100);
  assert.deepEqual(await found('%'), ['50% off']);
  assert.deepEqual(await found('_'), []);
  assert.deepEqual(await found(`'s "here" [x]*`), ['it\'s "here" [x]*']);
  assert.deepEqual(await found("' OR 1=1 --"), []);
});

test('totals and spending cover exactly what a search lists, together with the other filters', async () => {
  const { reports, add, found } = await setup();
  await add('lunch', '2026-01-01', 100);
  await add('lunch', '2026-02-01', 250);
  await add('lunch', '2026-02-02', 999, FOOD, 'USD');
  await add('bus', '2026-02-01', 7000, TRANSPORT);
  const filter = { from: '2026-02-01', currencyCode: 'PHP' };
  assert.deepEqual(await found('lunch', filter), ['lunch']);
  assert.deepEqual(await reports.totals({ ...filter, search: 'lunch' }), [
    { currencyCode: 'PHP', incomeMinor: 0, expenseMinor: 250, netMinor: -250 },
  ]);
  assert.deepEqual((await reports.spendingByCategory({ ...filter, search: 'lunch' })).map((s) => s.totalMinor), [250]);
});

test('transactions can be sorted by date and by amount', async () => {
  const { transactions, add } = await setup();
  await add('b', '2026-01-02', 300);
  await add('a', '2026-01-01', 200, SALARY);
  await add('c', '2026-01-02', 1000);
  await add('d', '2026-01-03', 200);
  const notes = async (sort: 'newest' | 'oldest' | 'largest' | 'smallest') =>
    (await transactions.list({}, sort)).map((t) => t.note).join('');
  assert.equal(await notes('newest'), 'dcba');
  assert.equal(await notes('oldest'), 'abcd');
  assert.equal(await notes('largest'), 'cbda');
  assert.equal(await notes('smallest'), 'dabc');
});

test('sorting by amount never compares different currencies', async () => {
  const { transactions, add } = await setup();
  await add('php small', '2026-01-01', 100);
  await add('usd', '2026-01-01', 500, FOOD, 'USD');
  await add('php large', '2026-01-01', 90_000);
  assert.deepEqual((await transactions.list({}, 'largest')).map((t) => t.note), ['php large', 'php small', 'usd']);
  assert.deepEqual((await transactions.list({}, 'smallest')).map((t) => t.note), ['php small', 'php large', 'usd']);
});

test('sorting by name uses the note, or the category without one, ignoring case and accents', async () => {
  const { transactions, add } = await setup();
  await add('zoo', '2026-01-01', 1);
  await add(null, '2026-01-02', 2); // Food
  await add('Ñora', '2026-01-03', 3);
  await add('apple', '2026-01-04', 4);
  await add('Banana', '2026-01-05', 5);
  await add('nova', '2026-01-06', 6);
  await add('apple', '2026-01-07', 7);
  assert.deepEqual((await transactions.list({}, 'name')).map((t) => t.amountMinor), [7, 4, 5, 2, 3, 6, 1]);
});

test('10,000 transactions with different notes can be searched and sorted', async () => {
  const { db, transactions, found } = await setup();
  await db.run(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10000)
     INSERT INTO transactions (id, amount_minor, type, currency_code, transaction_date, category_id, note, created_at, updated_at)
     SELECT 'id' || i, i, 'expense', 'PHP', date('2020-01-01', '+' || (i % 2000) || ' days'), '${FOOD}', 'Niño ' || i, 'now', 'now' FROM n`,
  );
  assert.equal((await found('niño')).length, 10_000);
  assert.deepEqual(await found('niño 10000'), ['Niño 10000']);
  assert.equal((await transactions.list({}, 'name')).length, 10_000);
});
