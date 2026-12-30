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
