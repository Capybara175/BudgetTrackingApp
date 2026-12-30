import { datesBetween } from './calendar.ts';
import type { Period } from './period.ts';
import type { IsoDate } from './types.ts';

/** In the minor unit of one currency. */
export interface Amounts {
  incomeMinor: number;
  expenseMinor: number;
}

export interface DayAmounts extends Amounts {
  date: IsoDate;
}

/** One entry for every day of the period, with zeros where `days` has none. */
export function fillDays(period: Period, days: readonly DayAmounts[]): DayAmounts[] {
  const byDate = new Map(days.map((day) => [day.date, day]));
  return datesBetween(period).map((date) => byDate.get(date) ?? { date, incomeMinor: 0, expenseMinor: 0 });
}

/** Together, for the days that fall in the period. Exact as long as the total of all `days` is. */
export function amountsIn(days: readonly DayAmounts[], { from, to }: Period): Amounts {
  const sum = { incomeMinor: 0, expenseMinor: 0 };
  for (const { date, incomeMinor, expenseMinor } of days) {
    if (date < from || date > to) continue;
    sum.incomeMinor += incomeMinor;
    sum.expenseMinor += expenseMinor;
  }
  return sum;
}
