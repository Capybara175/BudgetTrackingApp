import assert from 'node:assert/strict';
import { test } from 'node:test';

import { initializeDatabase } from '../src/db/initialize.ts';
import { amountsIn, fillDays } from '../src/domain/analytics.ts';
import { dayCount, weeksBetween } from '../src/domain/calendar.ts';
import { incomeLeftPercent } from '../src/domain/money.ts';
import { monthsIn, moveView, PERIOD_KINDS, periodContaining } from '../src/domain/period.ts';
import type { TransactionFilter } from '../src/domain/transaction-filter.ts';
import { createReportsRepository } from '../src/repositories/reports.ts';
import { createTransactionsRepository } from '../src/repositories/transactions.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

const RULES = { monthStartDay: 1, firstDayOfWeek: 1 };

async function setup() {
  const db = await initializeDatabase(openNodeConnection());
  const transactions = createTransactionsRepository(db);
  const add = (transactionDate: string, amountMinor: number, type: 'income' | 'expense' = 'expense', currencyCode = 'PHP', note = '') =>
    transactions.create({
      transactionDate, amountMinor, type, currencyCode, note,
      categoryId: type === 'income' ? 'builtin-income-salary' : 'builtin-expense-food',
    });
  return { add, reports: createReportsRepository(db) };
}

test('daily amounts are given per currency and day, with income and expenses apart', async () => {
  const { add, reports } = await setup();
  await add('2026-01-02', 100);
  await add('2026-01-02', 50);
  await add('2026-01-02', 900, 'income');
  await add('2026-01-01', 7);
  await add('2026-01-02', 3, 'expense', 'USD');
  assert.deepEqual(await reports.daily({}), [
    { currencyCode: 'PHP', date: '2026-01-01', incomeMinor: 0, expenseMinor: 7 },
    { currencyCode: 'PHP', date: '2026-01-02', incomeMinor: 900, expenseMinor: 150 },
    { currencyCode: 'USD', date: '2026-01-02', incomeMinor: 0, expenseMinor: 3 },
  ]);
  assert.deepEqual(await reports.daily({ type: 'expense', from: '2026-01-02', currencyCode: 'PHP' }), [
    { currencyCode: 'PHP', date: '2026-01-02', incomeMinor: 0, expenseMinor: 150 },
  ]);
});

test('daily and monthly amounts add up to the period total, for every kind of period and any start day', async () => {
  const { add, reports } = await setup();
  for (let i = 0; i < 500; i += 1) {
    const date = new Date(Date.UTC(2025, 10, 1 + ((i * 7) % 500))).toISOString().slice(0, 10);
    await add(date, 101 + i * 13, i % 5 === 0 ? 'income' : 'expense', i % 7 === 0 ? 'USD' : 'PHP', i % 2 ? 'odd' : 'even');
  }
  for (const monthStartDay of [1, 15, 31]) {
    const rules = { monthStartDay, firstDayOfWeek: 0 };
    for (const kind of PERIOD_KINDS) {
      const period = periodContaining('2026-05-20', kind, rules);
      const filters: TransactionFilter[] = [period, { ...period, search: 'odd' }];
      for (const filter of filters) {
        const daily = await reports.daily(filter);
        const totals = await reports.totals(filter);
        assert.ok(totals.length > 0);
        for (const { currencyCode, incomeMinor, expenseMinor } of totals) {
          const days = fillDays(period, daily.filter((day) => day.currencyCode === currencyCode));
          assert.equal(days.length, dayCount(period));
          assert.deepEqual(amountsIn(days, period), { incomeMinor, expenseMinor });
          if (kind === 'week') continue;
          const months = monthsIn(period, rules).map((month) => amountsIn(days, month));
          assert.equal(months.length, { month: 1, quarter: 3, year: 12 }[kind]);
          assert.equal(months.reduce((sum, month) => sum + month.expenseMinor, 0), expenseMinor);
          assert.equal(months.reduce((sum, month) => sum + month.incomeMinor, 0), incomeMinor);
        }
      }
    }
  }
});

test('days without transactions are zero', () => {
  const day = { date: '2026-02-28', incomeMinor: 5, expenseMinor: 6 };
  assert.deepEqual(fillDays({ from: '2026-02-27', to: '2026-03-01' }, [day]), [
    { date: '2026-02-27', incomeMinor: 0, expenseMinor: 0 },
    day,
    { date: '2026-03-01', incomeMinor: 0, expenseMinor: 0 },
  ]);
});

test('income left as a percentage is rounded down, and unknown without income', () => {
  assert.equal(incomeLeftPercent(1000, 250), 75);
  assert.equal(incomeLeftPercent(1000, 0), 100);
  assert.equal(incomeLeftPercent(3, 1), 66);
  assert.equal(incomeLeftPercent(1000, 1000), 0);
  assert.equal(incomeLeftPercent(1000, 1001), -1); // Not 0, which would hide that too much was spent.
  assert.equal(incomeLeftPercent(1000, 2500), -150);
  assert.equal(incomeLeftPercent(0, 500), null);
  assert.equal(incomeLeftPercent(0, 0), null);
  assert.equal(incomeLeftPercent(Number.MAX_SAFE_INTEGER, 1), 99);
});

test('a calendar can cover any dates, in full weeks', () => {
  assert.deepEqual(weeksBetween({ from: '2026-01-30', to: '2026-02-03' }, 1), [
    [null, null, null, null, '2026-01-30', '2026-01-31', '2026-02-01'],
    ['2026-02-02', '2026-02-03', null, null, null, null, null],
  ]);
  assert.equal(dayCount({ from: '2026-01-01', to: '2026-12-31' }), 365);
  assert.equal(dayCount({ from: '2026-01-01', to: '2026-01-01' }), 1);
});

test('changing the kind of period keeps the same date in view', () => {
  // Two months back from December, then a week: the week is in October, not the current one.
  const november = moveView('2026-12-31', 'month', RULES, -1, '2026-12-31');
  assert.equal(november, '2026-11-01');
  const october = moveView('2026-11-01', 'month', RULES, -1, '2026-12-31');
  assert.equal(october, '2026-10-01');
  assert.deepEqual(periodContaining('2026-10-01', 'week', RULES), { from: '2026-09-28', to: '2026-10-04' });
  assert.deepEqual(periodContaining('2026-10-01', 'quarter', RULES), { from: '2026-10-01', to: '2026-12-31' });
});

test('moving back to the current period follows today again', () => {
  assert.equal(moveView('2026-11-01', 'month', RULES, 1, '2026-12-31'), null);
  assert.equal(moveView('2026-12-31', 'month', RULES, 1, '2026-12-31'), '2027-01-01');
});
