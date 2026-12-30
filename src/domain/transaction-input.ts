import { isSupportedCurrency } from './currency.ts';
import { isIsoDate } from './date.ts';
import type { FieldIssue } from './errors.ts';
import type { Transaction } from './types.ts';

/** What the user provides. Updating replaces all of these fields. */
export type TransactionInput = Pick<
  Transaction,
  'amountMinor' | 'type' | 'currencyCode' | 'transactionDate' | 'categoryId'
> &
  Partial<Pick<Transaction, 'accountId' | 'note'>>;

export type TransactionIssue = FieldIssue<keyof TransactionInput>;

/** Checks that need no database. The repository also checks the category and account. */
export function checkTransactionInput(input: TransactionInput): TransactionIssue[] {
  const issues: TransactionIssue[] = [];
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) {
    issues.push({ field: 'amountMinor', message: 'Amount must be a whole number of minor units above zero' });
  }
  if (input.type !== 'income' && input.type !== 'expense') {
    issues.push({ field: 'type', message: 'Choose income or expense' });
  }
  if (!isSupportedCurrency(input.currencyCode)) {
    issues.push({ field: 'currencyCode', message: 'Enter a supported currency code, such as PHP' });
  }
  if (!isIsoDate(input.transactionDate)) {
    issues.push({ field: 'transactionDate', message: 'Enter a real date as YYYY-MM-DD' });
  }
  return issues;
}
