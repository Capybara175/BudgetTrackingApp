import { isIsoDate } from './date.ts';
import { ValidationError, type FieldIssue } from './errors.ts';
import type { IsoDate, TransactionType } from './types.ts';

/** Every condition given must match. Leaving one out means "any". */
export interface TransactionFilter {
  /** First day included. */
  from?: IsoDate;
  /** Last day included. */
  to?: IsoDate;
  type?: TransactionType;
  categoryId?: string;
  accountId?: string;
  currencyCode?: string;
  /** Text to find in the note, category name or account name. Blank means any. */
  search?: string;
}

/** `name` is the note, or the category if there is none. */
export const TRANSACTION_SORTS = ['newest', 'oldest', 'largest', 'smallest', 'name'] as const;
export type TransactionSort = (typeof TRANSACTION_SORTS)[number];

export function assertValidFilter({ from, to }: TransactionFilter): void {
  const issues: FieldIssue<keyof TransactionFilter>[] = [];
  if (from !== undefined && !isIsoDate(from)) {
    issues.push({ field: 'from', message: 'Enter the start date as a real date, YYYY-MM-DD' });
  }
  if (to !== undefined && !isIsoDate(to)) {
    issues.push({ field: 'to', message: 'Enter the end date as a real date, YYYY-MM-DD' });
  }
  // ISO dates sort correctly as text.
  if (issues.length === 0 && from !== undefined && to !== undefined && from > to) {
    issues.push({ field: 'to', message: 'The end date is before the start date' });
  }
  if (issues.length > 0) throw new ValidationError(issues);
}
