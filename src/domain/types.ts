/** Income and expense. Amounts are always positive; the type carries the direction. */
export type TransactionType = 'income' | 'expense';

export const ACCOUNT_TYPES = ['cash', 'bank', 'credit_card', 'e_wallet', 'other'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const FREQUENCIES = ['daily', 'weekly', 'monthly', 'yearly'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

/** Calendar date, `YYYY-MM-DD`, with no time or time zone. */
export type IsoDate = string;

/** UTC instant, as produced by `Date.prototype.toISOString`. */
export type IsoTimestamp = string;

export interface Transaction {
  id: string;
  /** Positive integer in the currency's minor unit (e.g. centavos). */
  amountMinor: number;
  type: TransactionType;
  currencyCode: string;
  transactionDate: IsoDate;
  categoryId: string;
  accountId: string | null;
  note: string | null;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export interface Category {
  id: string;
  name: string;
  type: TransactionType;
  isBuiltIn: boolean;
  isArchived: boolean;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export interface Account {
  id: string;
  name: string;
  accountType: AccountType;
  currencyCode: string;
  /** Integer in the currency's minor unit; may be negative (e.g. credit card debt). */
  openingBalanceMinor: number;
  isArchived: boolean;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

/** A schedule that adds an ordinary transaction on each of its dates. */
export interface RecurringTransaction
  extends Pick<Transaction, 'amountMinor' | 'type' | 'currencyCode' | 'categoryId' | 'accountId' | 'note'> {
  id: string;
  frequency: Frequency;
  startDate: IsoDate;
  /** Last day on which a transaction may be added; null to continue until stopped. */
  endDate: IsoDate | null;
  /** How many transactions it has added so far, which determines the next date. */
  addedCount: number;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export interface Settings {
  /** Null until the user chooses one. */
  preferredCurrencyCode: string | null;
}
