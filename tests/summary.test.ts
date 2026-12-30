import assert from 'node:assert/strict';
import { test } from 'node:test';

import { initializeDatabase } from '../src/db/initialize.ts';
import { ringSlices, shares } from '../src/domain/ring.ts';
import type { TransactionFilter } from '../src/domain/transaction-filter.ts';
import { createReportsRepository } from '../src/repositories/reports.ts';
import { createTransactionsRepository } from '../src/repositories/transactions.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

test('shares are whole percentages that add up to 100', () => {
  assert.deepEqual(shares([1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(shares([50, 25, 25]), [50, 25, 25]);
  assert.deepEqual(shares([9_999, 1]), [100, 0]);
  assert.deepEqual(shares([7]), [100]);
  assert.deepEqual(shares([]), []);
});

test('shares are exact for the largest amounts', () => {
  assert.deepEqual(shares([Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]), [50, 50]);
});

test('ring slices follow each other and close the ring', () => {
  const slices = ringSlices([50, 25, 25], 5);
  assert.deepEqual(slices, [
    { start: 0, length: 0.5, isRest: false },
    { start: 0.5, length: 0.25, isRest: false },
    { start: 0.75, length: 0.25, isRest: false },
  ]);
  assert.deepEqual(ringSlices([], 5), []);
});

test('amounts beyond the limit share one last slice', () => {
  const slices = ringSlices([40, 20, 20, 10, 10], 3);
  assert.deepEqual(slices.map(({ isRest }) => isRest), [false, false, false, true]);
  assert.deepEqual(slices.at(-1), { start: 0.8, length: 0.2, isRest: true });
  // A single amount too many still becomes "the rest", and exactly the limit does not.
  assert.equal(ringSlices([3, 2, 1], 3).some(({ isRest }) => isRest), false);
});

test('the summary matches the activity list for the same period, account and currency', async () => {
  const db = await initializeDatabase(openNodeConnection());
  for (const [id, code] of [['cash', 'PHP'], ['bank', 'PHP'], ['usd', 'USD']]) {
    await db.run(
      `INSERT INTO accounts (id, name, account_type, currency_code, created_at, updated_at)
       VALUES (?, ?, 'cash', ?, 'now', 'now')`,
      [id ?? '', id ?? '', code ?? ''],
    );
  }
  const transactions = createTransactionsRepository(db);
  const reports = createReportsRepository(db);
  const categories = ['builtin-expense-food', 'builtin-expense-transport', 'builtin-expense-health', 'builtin-income-salary'];
  for (let i = 0; i < 120; i += 1) {
    const categoryId = categories[i % 4] ?? '';
    const accountId = [null, 'cash', 'bank', 'usd'][Math.floor(i / 4) % 4] ?? null;
    await transactions.create({
      amountMinor: 101 + i * 37,
      type: categoryId.includes('income') ? 'income' : 'expense',
      currencyCode: accountId === 'usd' ? 'USD' : 'PHP',
      transactionDate: `2026-0${1 + (i % 3)}-${String(1 + (i % 28)).padStart(2, '0')}`,
      categoryId,
      accountId,
    });
  }
  const month = { from: '2026-02-01', to: '2026-02-28' };
  const filters: TransactionFilter[] = [{}, month, { ...month, accountId: 'cash' }, { ...month, currencyCode: 'USD' }];
  for (const filter of filters) {
    const list = await transactions.list(filter);
    assert.ok(list.length > 0);
    const spending = await reports.spendingByCategory(filter);
    for (const { currencyCode, incomeMinor, expenseMinor } of await reports.totals(filter)) {
      const listed = (type: string, categoryId?: string) =>
        list
          .filter((t) => t.currencyCode === currencyCode && t.type === type && (!categoryId || t.categoryId === categoryId))
          .reduce((sum, t) => sum + t.amountMinor, 0);
      assert.equal(incomeMinor, listed('income'));
      assert.equal(expenseMinor, listed('expense'));
      const own = spending.filter((item) => item.currencyCode === currencyCode);
      for (const item of own) assert.equal(item.totalMinor, listed('expense', item.categoryId));
      assert.equal(own.reduce((sum, item) => sum + item.totalMinor, 0), expenseMinor);
    }
  }
});
