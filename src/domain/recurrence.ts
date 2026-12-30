import type { Frequency, IsoDate } from './types.ts';

/**
 * Date of the occurrence `index` steps after `start` (index 0 is `start` itself).
 *
 * Always counted from the start date, never from the previous occurrence: the 31st becomes
 * 28 February in a short month and is still the 31st in March.
 *
 * Work days are Monday to Friday; holidays are not known. A start on a weekend moves to Monday.
 */
export function occurrenceDate(start: IsoDate, frequency: Frequency, index: number): IsoDate {
  const [year = 0, month = 0, day = 0] = start.split('-').map(Number);
  // UTC has no daylight saving, so adding days cannot skip or repeat one.
  const format = (date: Date) => date.toISOString().slice(0, 10);
  if (frequency === 'daily' || frequency === 'weekly') {
    return format(new Date(Date.UTC(year, month - 1, day + index * (frequency === 'weekly' ? 7 : 1))));
  }
  if (frequency === 'workday') {
    // 0 is Monday. Counted in work days from the Monday of the week in which it starts.
    const weekday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
    const isWeekend = weekday > 4;
    const monday = day - weekday + (isWeekend ? 7 : 0);
    const workDays = (isWeekend ? 0 : weekday) + index;
    return format(new Date(Date.UTC(year, month - 1, monday + Math.floor(workDays / 5) * 7 + (workDays % 5))));
  }
  const months = month - 1 + index * (frequency === 'yearly' ? 12 : 1);
  const lastDay = new Date(Date.UTC(year, months + 1, 0)).getUTCDate();
  return format(new Date(Date.UTC(year, months, Math.min(day, lastDay))));
}

/**
 * What an edit form should save as the next date, given what is typed and what it was opened with.
 * Null keeps the pattern, even if that date has come due while the form was open.
 */
export function editedNextDate(
  text: string,
  opened: { nextDate: IsoDate | null; frequency: Frequency },
  frequency: Frequency,
): IsoDate | null {
  const typed = text.trim();
  return typed === '' || (typed === opened.nextDate && frequency === opened.frequency) ? null : typed;
}
