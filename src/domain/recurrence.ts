import type { Frequency, IsoDate } from './types.ts';

/**
 * Date of the occurrence `index` steps after `start` (index 0 is `start` itself).
 *
 * Always counted from the start date, never from the previous occurrence: the 31st becomes
 * 28 February in a short month and is still the 31st in March.
 */
export function occurrenceDate(start: IsoDate, frequency: Frequency, index: number): IsoDate {
  const [year = 0, month = 0, day = 0] = start.split('-').map(Number);
  // UTC has no daylight saving, so adding days cannot skip or repeat one.
  const format = (date: Date) => date.toISOString().slice(0, 10);
  if (frequency === 'daily' || frequency === 'weekly') {
    return format(new Date(Date.UTC(year, month - 1, day + index * (frequency === 'weekly' ? 7 : 1))));
  }
  const months = month - 1 + index * (frequency === 'yearly' ? 12 : 1);
  const lastDay = new Date(Date.UTC(year, months + 1, 0)).getUTCDate();
  return format(new Date(Date.UTC(year, months, Math.min(day, lastDay))));
}
