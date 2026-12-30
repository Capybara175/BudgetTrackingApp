import assert from 'node:assert/strict';
import { test } from 'node:test';

import { occurrenceDate } from '../src/domain/recurrence.ts';
import type { Frequency } from '../src/domain/types.ts';

const cases: [start: string, frequency: Frequency, expected: string[]][] = [
  ['2026-02-27', 'daily', ['2026-02-27', '2026-02-28', '2026-03-01']],
  ['2026-12-25', 'weekly', ['2026-12-25', '2027-01-01', '2027-01-08']],
  // The day comes from the start date every time, so a short month does not shift later ones.
  ['2026-01-31', 'monthly', ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']],
  ['2026-11-15', 'monthly', ['2026-11-15', '2026-12-15', '2027-01-15']],
  ['2028-02-29', 'yearly', ['2028-02-29', '2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']],
];
for (const [start, frequency, expected] of cases) {
  test(`${frequency} from ${start}`, () => {
    assert.deepEqual(expected.map((_, index) => occurrenceDate(start, frequency, index)), expected);
  });
}

test('work days run from Monday to Friday and skip weekends', () => {
  const dates = (start: string, count: number) =>
    Array.from({ length: count }, (_, index) => occurrenceDate(start, 'workday', index));
  // 1 January 2026 is a Thursday.
  assert.deepEqual(dates('2026-01-01', 4), ['2026-01-01', '2026-01-02', '2026-01-05', '2026-01-06']);
  assert.deepEqual(dates('2026-01-03', 2), ['2026-01-05', '2026-01-06']);
  assert.deepEqual(dates('2026-01-04', 2), ['2026-01-05', '2026-01-06']);
  for (const start of ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05']) {
    const all = dates(start, 600);
    assert.equal(new Set(all).size, 600);
    assert.ok(all.every((date) => ![0, 6].includes(new Date(date).getUTCDay())), start);
    assert.deepEqual(all, [...all].sort());
  }
});
