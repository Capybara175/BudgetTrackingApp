/** Income and expense. Amounts are always positive; the type carries the direction. */
export type TransactionType = 'income' | 'expense';

export const ACCOUNT_TYPES = ['cash', 'bank', 'credit_card', 'e_wallet', 'other'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const FREQUENCIES = ['daily', 'workday', 'weekly', 'monthly', 'yearly'] as const;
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
  /** Where the dates are counted from. Editing the schedule moves it. */
  startDate: IsoDate;
  /** Last day on which a transaction may be added; null to continue until stopped. */
  endDate: IsoDate | null;
  /** How many dates since the start date have been dealt with, which determines the next date. */
  addedCount: number;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export const GOAL_STATUSES = ['active', 'paused', 'completed'] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

export interface SavingsGoal {
  id: string;
  name: string;
  currencyCode: string;
  /** Where the money is set aside; null if the goal only tracks progress. */
  accountId: string | null;
  targetMinor: number;
  targetDate: IsoDate | null;
  /** Amount of the first box. This and `boxCount` are null unless the goal is a box challenge. */
  boxStepMinor: number | null;
  boxCount: number | null;
  status: GoalStatus;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export const ENTRY_TYPES = ['contribution', 'withdrawal'] as const;

export interface SavingsEntry {
  id: string;
  goalId: string;
  type: (typeof ENTRY_TYPES)[number];
  /** Always positive; the type carries the direction. */
  amountMinor: number;
  entryDate: IsoDate;
  /** The box this contribution filled, if any. */
  boxNumber: number | null;
  note: string | null;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

/** A spending limit for one currency from one day to another, both included. */
export interface Budget {
  id: string;
  currencyCode: string;
  startDate: IsoDate;
  endDate: IsoDate;
  limitMinor: number;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

/** Named after the thousands separator: 1234.50, 1,234.50, 1.234,50 and 1 234.50. */
export const NUMBER_FORMATS = ['plain', 'comma', 'point', 'space'] as const;
export const APPEARANCES = ['system', 'light', 'dark'] as const;
export const LANGUAGES = ['en', 'fil'] as const;
export type Language = (typeof LANGUAGES)[number];

/** Only how things are shown. None of these changes what is stored. */
export interface DisplaySettings {
  numberFormat: (typeof NUMBER_FORMATS)[number];
  /** Shows 100.00 as 100, but 100.50 stays as it is. */
  hidesZeroDecimals: boolean;
  appearance: (typeof APPEARANCES)[number];
  language: Language;
  hidesAmounts: boolean;
  usesHaptics: boolean;
}

/** The same as in the database, for before the settings are read. */
export const DEFAULT_DISPLAY: DisplaySettings = {
  numberFormat: 'plain',
  hidesZeroDecimals: false,
  appearance: 'system',
  language: 'en',
  hidesAmounts: false,
  usesHaptics: true,
};

/** Times are `HH:MM` in the phone's own time zone. They are kept while the reminder is off. */
export interface ReminderSettings {
  /** On each date on which a recurring transaction is due. */
  remindsOfDue: boolean;
  dueReminderTime: string;
  /** Every day, to record spending. */
  remindsDaily: boolean;
  dailyReminderTime: string;
}

/** The same as in the database. */
export const DEFAULT_REMINDERS: ReminderSettings = {
  remindsOfDue: false,
  dueReminderTime: '09:00',
  remindsDaily: false,
  dailyReminderTime: '20:00',
};

export interface Settings extends DisplaySettings, ReminderSettings {
  /** Null until the user chooses one. */
  preferredCurrencyCode: string | null;
  /** 1 to 31. A shorter month starts on its last day. */
  monthStartDay: number;
  /** 0 is Sunday and 6 is Saturday, as in JavaScript's `getDay`. */
  firstDayOfWeek: number;
}
