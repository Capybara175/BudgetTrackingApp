import type { Period } from './period.ts';
import type { IsoDate } from './types.ts';

/** Calendar month, `YYYY-MM`. */
export type IsoMonth = string;

const DAY_MS = 86_400_000;
const utc = (date: IsoDate) => new Date(`${date}T00:00:00Z`); // UTC has no daylight saving, so all days are equal.

export const monthOf = (date: IsoDate): IsoMonth => date.slice(0, 7);

/** Both days included. */
export const dayCount = ({ from, to }: Period) => Math.round((utc(to).getTime() - utc(from).getTime()) / DAY_MS) + 1;

/** Every day from the first to the last, both included. */
export const datesBetween = (period: Period): IsoDate[] =>
  Array.from({ length: dayCount(period) }, (_, index) =>
    new Date(utc(period.from).getTime() + index * DAY_MS).toISOString().slice(0, 10),
  );

/** The days in full weeks; null where a week reaches outside them. */
export function weeksBetween(period: Period, firstDayOfWeek: number): (IsoDate | null)[][] {
  const dates = datesBetween(period);
  const blanks = (utc(period.from).getUTCDay() - firstDayOfWeek + 7) % 7;
  return Array.from({ length: Math.ceil((blanks + dates.length) / 7) }, (_, week) =>
    Array.from({ length: 7 }, (_, weekday) => dates[week * 7 + weekday - blanks] ?? null),
  );
}

/** The days of a month in full weeks; null where a week reaches into another month. */
export function monthWeeks(month: IsoMonth, firstDayOfWeek: number): (IsoDate | null)[][] {
  const last = new Date(utc(`${moveMonth(month, 1)}-01`).getTime() - DAY_MS).toISOString().slice(0, 10);
  return weeksBetween({ from: `${month}-01`, to: last }, firstDayOfWeek);
}

export function moveMonth(month: IsoMonth, by: number): IsoMonth {
  const date = utc(`${month}-01`);
  date.setUTCMonth(date.getUTCMonth() + by);
  return monthOf(date.toISOString());
}
