import type { IsoDate } from './types.ts';

export function isIsoDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  // Some engines roll 30 February over into March, so check that the day survived.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

/** The calendar day at `date` in the device's time zone. (`toISOString` would give the UTC day.) */
export function toIsoDate(date: Date): IsoDate {
  const pad = (value: number, length: number) => String(value).padStart(length, '0');
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`;
}

/** First and last day of the month containing `date`, moved by `offset` months (-1 is the month before). */
export function monthRange(date: Date, offset = 0): { from: IsoDate; to: IsoDate } {
  const month = date.getMonth() + offset;
  return {
    from: toIsoDate(new Date(date.getFullYear(), month, 1)),
    // Day 0 of the following month is the last day of this one.
    to: toIsoDate(new Date(date.getFullYear(), month + 1, 0)),
  };
}
