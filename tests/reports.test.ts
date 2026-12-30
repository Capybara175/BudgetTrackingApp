import assert from 'node:assert/strict';
import { test } from 'node:test';

import { initializeDatabase } from '../src/db/initialize.ts';
import { ValidationError } from '../src/domain/errors.ts';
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
     VALUES ('cash', 'Cash', 'cash', 'PHP', 'now', 'now')`,
  );
  const transactions = createTransactionsRepository(db);
  const add = (
    note: string, transactionDate: string, amountMinor: number, categoryId: string,
    { currencyCode = 'PHP', accountId = null }: { currencyCode?: string; accountId?: string | null } = {},
  ) => {
    const type: TransactionType = categoryId === SALARY ? 'income' : 'expense';
    return transactions.create({ note, transactionDate, amountMinor, type, categoryId, currencyCode, accountId });
  };
  return { db, transactions, reports: createReportsRepository(db), add };
}

async function setupSample() {
  const context = await setup();
  const { add } = context;
  await add('dec', '2025-12-31', 700, FOOD);
  await add('pay', '2026-01-01', 100_000, SALARY);
  await add('lunch', '2026-01-15', 1050, FOOD, { accountId: 'cash' });
  await add('usd', '2026-01-20', 300, FOOD, { currencyCode: 'USD' });
  await add('bus', '2026-01-31', 2000, TRANSPORT);
  await add('feb', '2026-02-01', 900, FOOD);
  return context;
}

const filters: [name: string, filter: TransactionFilter, notes: string[]][] = [
  ['no filter', {}, ['feb', 'bus', 'usd', 'lunch', 'pay', 'dec']],
  ['a date range including both end days', { from: '2026-01-01', to: '2026-01-31' }, ['bus', 'usd', 'lunch', 'pay']],
  ['only a start date', { from: '2026-01-31' }, ['feb', 'bus']],
  ['only an end date', { to: '2026-01-01' }, ['pay', 'dec']],
  ['type', { type: 'income' }, ['pay']],
  ['category', { categoryId: TRANSPORT }, ['bus']],
  ['account', { accountId: 'cash' }, ['lunch']],
  ['several filters together', { from: '2026-01-01', type: 'expense', categoryId: FOOD }, ['feb', 'usd', 'lunch']],
  ['SQL text, treated as a plain value', { categoryId: "x' OR 1=1 --" }, []],
];
for (const [name, filter, notes] of filters) {
  test(`listing by ${name}`, async () => {
    const { transactions } = await setupSample();
    assert.deepEqual((await transactions.list(filter)).map((t) => t.note), notes);
  });
}

test('totals are kept separate for each currency', async () => {
  const { reports } = await setupSample();
  assert.deepEqual(await reports.totals({ from: '2026-01-01', to: '2026-01-31' }), [
    { currencyCode: 'PHP', incomeMinor: 100_000, expenseMinor: 3050, netMinor: 96_950 },
    { currencyCode: 'USD', incomeMinor: 0, expenseMinor: 300, netMinor: -300 },
  ]);
});

test('totals respect the other filters', async () => {
  const { reports } = await setupSample();
  assert.deepEqual(await reports.totals({ accountId: 'cash' }), [
    { currencyCode: 'PHP', incomeMinor: 0, expenseMinor: 1050, netMinor: -1050 },
  ]);
});

test('the list, totals and spending can be limited to one currency', async () => {
  const { reports, transactions } = await setupSample();
  const filter = { currencyCode: 'USD' };
  assert.deepEqual((await transactions.list(filter)).map((t) => t.note), ['usd']);
  assert.deepEqual(await reports.totals(filter), [{ currencyCode: 'USD', incomeMinor: 0, expenseMinor: 300, netMinor: -300 }]);
  assert.deepEqual((await reports.spendingByCategory(filter)).map((s) => [s.currencyCode, s.totalMinor]), [['USD', 300]]);
});

test('the currencies in use are listed once each', async () => {
  const { reports } = await setupSample();
  assert.deepEqual(await reports.currencies(), ['PHP', 'USD']);
  assert.deepEqual(await (await setup()).reports.currencies(), []);
});

test('spending is grouped by currency and category, largest first, without income', async () => {
  const { reports } = await setupSample();
  assert.deepEqual(await reports.spendingByCategory({ from: '2026-01-01' }), [
    { currencyCode: 'PHP', categoryId: TRANSPORT, categoryName: 'Transport', totalMinor: 2000 },
    { currencyCode: 'PHP', categoryId: FOOD, categoryName: 'Food', totalMinor: 1950 },
    { currencyCode: 'USD', categoryId: FOOD, categoryName: 'Food', totalMinor: 300 },
  ]);
  assert.deepEqual(await reports.spendingByCategory({ type: 'income' }), []);
});

test('spending in an archived category still counts', async () => {
  const { db, reports } = await setupSample();
  await db.run('UPDATE categories SET is_archived = 1 WHERE id = ?', [TRANSPORT]);
  assert.deepEqual(await reports.spendingByCategory({ categoryId: TRANSPORT }), [
    { currencyCode: 'PHP', categoryId: TRANSPORT, categoryName: 'Transport', totalMinor: 2000 },
  ]);
});

test('a period without transactions has no totals', async () => {
  const { reports } = await setupSample();
  assert.deepEqual(await reports.totals({ from: '2030-01-01' }), []);
  assert.deepEqual(await reports.spendingByCategory({ from: '2030-01-01' }), []);
});

test('totals stay exact at the largest safe integer and are refused beyond it', async () => {
  const { reports, add } = await setup();
  await add('big', '2026-01-01', Number.MAX_SAFE_INTEGER - 1, FOOD);
  await add('one', '2026-01-01', 1, FOOD);
  assert.equal((await reports.totals({}))[0]?.expenseMinor, Number.MAX_SAFE_INTEGER);
  await add('over', '2026-01-01', 1, FOOD);
  await assert.rejects(reports.totals({}), /too large/);
  await assert.rejects(reports.spendingByCategory({}), /too large/);
});

const badFilters: [string, TransactionFilter, string][] = [
  ['an impossible start date', { from: '2026-02-30' }, 'from'],
  ['an incomplete end date', { to: '2026-01' }, 'to'],
  ['a start after the end', { from: '2026-02-01', to: '2026-01-31' }, 'to'],
];
for (const [name, filter, field] of badFilters) {
  test(`${name} is refused everywhere`, async () => {
    const { transactions, reports } = await setup();
    const isFieldError = (error: unknown) => error instanceof ValidationError && error.issues[0]?.field === field;
    await assert.rejects(transactions.list(filter), isFieldError);
    await assert.rejects(reports.totals(filter), isFieldError);
    await assert.rejects(reports.spendingByCategory(filter), isFieldError);
  });
}
