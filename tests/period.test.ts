import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PERIOD_KINDS, periodContaining, type PeriodKind, type PeriodRules } from '../src/domain/period.ts';

const rules = (monthStartDay = 1, firstDayOfWeek = 1): PeriodRules => ({ monthStartDay, firstDayOfWeek });
const dayAfter = (date: string) => new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10);

const cases: [name: string, date: string, kind: PeriodKind, PeriodRules, offset: number, from: string, to: string][] = [
  ['a calendar month', '2026-01-15', 'month', rules(), 0, '2026-01-01', '2026-01-31'],
  ['February in a leap year', '2028-02-10', 'month', rules(), 0, '2028-02-01', '2028-02-29'],
  ['the month before January', '2026-01-31', 'month', rules(), -1, '2025-12-01', '2025-12-31'],
  ['the month before, from a longer month', '2026-03-31', 'month', rules(), -1, '2026-02-01', '2026-02-28'],
  ['the start day itself', '2026-01-15', 'month', rules(15), 0, '2026-01-15', '2026-02-14'],
  ['the day before the start day', '2026-01-14', 'month', rules(15), 0, '2025-12-15', '2026-01-14'],
  ['a start on the 30th before February', '2026-02-27', 'month', rules(30), 0, '2026-01-30', '2026-02-27'],
  ['a start on the 30th in February', '2026-02-28', 'month', rules(30), 0, '2026-02-28', '2026-03-29'],
  ['a start on the 31st in a leap year', '2028-02-29', 'month', rules(31), 0, '2028-02-29', '2028-03-30'],
  ['a week from Monday', '2026-01-01', 'week', rules(), 0, '2025-12-29', '2026-01-04'],
  ['a week from Sunday', '2026-01-04', 'week', rules(1, 0), 0, '2026-01-04', '2026-01-10'],
  ['a week from Saturday', '2026-01-02', 'week', rules(1, 6), 0, '2025-12-27', '2026-01-02'],
  ['the next week', '2026-01-04', 'week', rules(), 1, '2026-01-05', '2026-01-11'],
  ['a quarter', '2026-05-31', 'quarter', rules(), 0, '2026-04-01', '2026-06-30'],
  ['the quarter before the first one', '2026-02-01', 'quarter', rules(), -1, '2025-10-01', '2025-12-31'],
  ['a year', '2026-12-31', 'year', rules(), 0, '2026-01-01', '2026-12-31'],
  ['a year of months from the 15th', '2026-01-14', 'year', rules(15), 0, '2025-01-15', '2026-01-14'],
];
for (const [name, date, kind, periodRules, offset, from, to] of cases) {
  test(`period: ${name}`, () => {
    assert.deepEqual(periodContaining(date, kind, periodRules, offset), { from, to });
  });
}

test('periods follow each other without gaps or overlaps, whatever the settings', () => {
  for (const kind of PERIOD_KINDS) {
    for (let day = 1; day <= 31; day += 1) {
      const settings = rules(day, day % 7);
      let current = periodContaining('2027-01-31', kind, settings);
      for (let offset = 1; offset <= 30; offset += 1) {
        const next = periodContaining('2027-01-31', kind, settings, offset);
        assert.equal(next.from, dayAfter(current.to), `${kind}, day ${day}, offset ${offset}`);
        // Both ends of a period lead back to that same period.
        assert.deepEqual(periodContaining(next.from, kind, settings), next);
        assert.deepEqual(periodContaining(next.to, kind, settings), next);
        current = next;
      }
    }
  }
});

test('three months make a quarter and twelve make a year', () => {
  for (const day of [1, 15, 30, 31]) {
    const year = periodContaining('2028-06-20', 'year', rules(day));
    const months = Array.from({ length: 12 }, (_, i) => periodContaining(year.from, 'month', rules(day), i));
    const quarters = Array.from({ length: 4 }, (_, i) => periodContaining(year.from, 'quarter', rules(day), i));
    assert.equal(months.at(-1)?.to, year.to);
    assert.deepEqual(quarters.map((q) => q.from), [0, 3, 6, 9].map((i) => months[i]?.from));
  }
});
