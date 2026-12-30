import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isIsoDate, monthRange, toIsoDate } from '../src/domain/date.ts';

test('only real calendar dates in YYYY-MM-DD form are valid', () => {
  for (const date of ['2026-01-15', '2028-02-29']) assert.equal(isIsoDate(date), true, date);
  for (const date of ['2026-02-29', '2026-13-01', '2026-1-5', '15/01/2026', '2026-01-15T00:00:00Z', '']) {
    assert.equal(isIsoDate(date), false, date);
  }
});

test('a moment is converted using the local calendar day', () => {
  assert.equal(toIsoDate(new Date(2026, 0, 5, 0, 30)), '2026-01-05');
  assert.equal(toIsoDate(new Date(2026, 11, 31, 23, 30)), '2026-12-31');
});

test('a month range covers the first to the last day', () => {
  assert.deepEqual(monthRange(new Date(2028, 1, 10)), { from: '2028-02-01', to: '2028-02-29' });
  assert.deepEqual(monthRange(new Date(2026, 11, 31)), { from: '2026-12-01', to: '2026-12-31' });
});

test('the previous month works across years and from a longer month', () => {
  assert.deepEqual(monthRange(new Date(2026, 0, 31), -1), { from: '2025-12-01', to: '2025-12-31' });
  assert.deepEqual(monthRange(new Date(2026, 2, 31), -1), { from: '2026-02-01', to: '2026-02-28' });
});
