import type { IsoDate, Settings } from './types.ts';

export const PERIOD_KINDS = ['week', 'month', 'quarter', 'year'] as const;
export type PeriodKind = (typeof PERIOD_KINDS)[number];

export interface Period {
  /** First day included. */
  from: IsoDate;
  /** Last day included. */
  to: IsoDate;
}

export type PeriodRules = Pick<Settings, 'monthStartDay' | 'firstDayOfWeek'>;

const MONTHS_IN = { month: 1, quarter: 3, year: 12 };

/**
 * The period that `date` falls in, moved by `offset` periods (-1 is the one before).
 *
 * Every screen must use this, so that they always agree about where a period starts and ends.
 * A month that is too short for the start day starts on its last day. Quarters and years consist
 * of whole months, so they start on the same day.
 */
export function periodContaining(date: IsoDate, kind: PeriodKind, rules: PeriodRules, offset = 0): Period {
  const [year = 0, month = 0, day = 0] = date.split('-').map(Number);
  if (kind === 'week') {
    const daysSinceStart = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() - rules.firstDayOfWeek + 7) % 7;
    const first = day - daysSinceStart + offset * 7;
    return { from: format(year, month - 1, first), to: format(year, month - 1, first + 6) };
  }
  // Months are counted from year 0. Before its start day, a date still belongs to the month before.
  const calendarMonth = year * 12 + month - 1;
  const ownMonth = day >= startDay(calendarMonth, rules) ? calendarMonth : calendarMonth - 1;
  const length = MONTHS_IN[kind];
  const first = (Math.floor(ownMonth / length) + offset) * length;
  const next = first + length;
  return {
    from: format(0, first, startDay(first, rules)),
    to: format(0, next, startDay(next, rules) - 1),
  };
}

const startDay = (monthCount: number, { monthStartDay }: PeriodRules) =>
  Math.min(monthStartDay, utcDate(0, monthCount + 1, 0).getUTCDate());

/** Out-of-range months and days carry over. UTC has no daylight saving, so no day is skipped. */
function utcDate(year: number, month: number, day: number): Date {
  const date = new Date(0);
  // Unlike `Date.UTC`, this does not read the years 0 to 99 as 1900 to 1999.
  date.setUTCFullYear(year, month, day);
  return date;
}

const format = (year: number, month: number, day: number): IsoDate =>
  utcDate(year, month, day).toISOString().slice(0, 10);
