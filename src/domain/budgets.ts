import type { IsoDate } from './types.ts';

export interface CategoryLimit {
  categoryId: string;
  limitMinor: number;
}

interface PastBudget {
  currencyCode: string;
  startDate: IsoDate;
  endDate: IsoDate;
  limitMinor: number;
  categories: (CategoryLimit & { isArchived: boolean })[];
}

export interface CopiedLimits extends Pick<PastBudget, 'startDate' | 'endDate' | 'limitMinor'> {
  categories: CategoryLimit[];
}

/** Months differ by up to 3 days and quarters and years by less, while a week is far from a month. */
const MAX_DAYS_APART = 3;

const daysIn = ({ startDate, endDate }: Pick<PastBudget, 'startDate' | 'endDate'>) =>
  (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000;

/**
 * Limits of the latest budget in this currency that starts before `period` and is about as long,
 * or null if there is none. A week's limits would make no sense for a month.
 */
export function limitsToCopy(
  budgets: readonly PastBudget[],
  currencyCode: string,
  period: Pick<PastBudget, 'startDate' | 'endDate'>,
): CopiedLimits | null {
  const [latest] = budgets
    .filter(
      (budget) =>
        budget.currencyCode === currencyCode &&
        budget.startDate < period.startDate &&
        // Never true while a date is still being typed, because its length is not a number.
        Math.abs(daysIn(budget) - daysIn(period)) <= MAX_DAYS_APART,
    )
    .sort((a, b) => b.startDate.localeCompare(a.startDate) || b.endDate.localeCompare(a.endDate));
  if (!latest) return null;
  const { startDate, endDate, limitMinor, categories } = latest;
  return {
    startDate,
    endDate,
    limitMinor,
    // Archived categories cannot be chosen for a new budget.
    categories: categories
      .filter((category) => !category.isArchived)
      .map((category) => ({ categoryId: category.categoryId, limitMinor: category.limitMinor })),
  };
}
