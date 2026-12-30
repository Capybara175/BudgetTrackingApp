import type { SqlExecutor } from '../db/database.ts';
import type { DayAmounts } from '../domain/analytics.ts';
import type { TransactionFilter } from '../domain/transaction-filter.ts';
import { whereTransactions } from './filter-sql.ts';
import { exactTotal } from './helpers.ts';

export interface CurrencyTotals {
  currencyCode: string;
  incomeMinor: number;
  expenseMinor: number;
  /** Income minus expenses; negative when more was spent than earned. */
  netMinor: number;
}

export interface CategorySpending {
  currencyCode: string;
  categoryId: string;
  categoryName: string;
  totalMinor: number;
}

export interface CurrencyDay extends DayAmounts {
  currencyCode: string;
}

/** All figures are per currency. Nothing here adds or converts between currencies. */
export interface ReportsRepository {
  /** One entry per currency that has matching transactions, by currency code. */
  totals(filter: TransactionFilter): Promise<CurrencyTotals[]>;
  /** Expenses only. By currency code, then largest total first. */
  spendingByCategory(filter: TransactionFilter): Promise<CategorySpending[]>;
  /** Only days that have matching transactions. By currency code, then by date. */
  daily(filter: TransactionFilter): Promise<CurrencyDay[]>;
  /** Codes of all currencies that any transaction uses, in order. */
  currencies(): Promise<string[]>;
}

/** Shared, so that daily amounts always add up to the totals. */
const INCOME_AND_EXPENSE = `
  CAST(SUM(CASE WHEN type = 'income' THEN amount_minor ELSE 0 END) AS TEXT) AS income,
  CAST(SUM(CASE WHEN type = 'expense' THEN amount_minor ELSE 0 END) AS TEXT) AS expense`;

export function createReportsRepository(db: SqlExecutor): ReportsRepository {
  return {
    async totals(filter) {
      const { where, params } = await whereTransactions(db, filter);
      const rows = await db.getAll<{ currencyCode: string; income: string; expense: string }>(
        `SELECT currency_code AS currencyCode, ${INCOME_AND_EXPENSE}
         FROM transactions ${where}
         GROUP BY currency_code ORDER BY currency_code`,
        params,
      );
      return rows.map(({ currencyCode, income, expense }) => {
        const incomeMinor = exactTotal(income);
        const expenseMinor = exactTotal(expense);
        return { currencyCode, incomeMinor, expenseMinor, netMinor: incomeMinor - expenseMinor };
      });
    },

    async spendingByCategory(filter) {
      const { where, params } = await whereTransactions(db, filter);
      const rows = await db.getAll<Omit<CategorySpending, 'totalMinor'> & { total: string }>(
        `SELECT transactions.currency_code AS currencyCode, categories.id AS categoryId,
                categories.name AS categoryName, CAST(SUM(transactions.amount_minor) AS TEXT) AS total
         FROM transactions JOIN categories ON categories.id = transactions.category_id
         ${where} AND transactions.type = 'expense'
         GROUP BY transactions.currency_code, categories.id
         ORDER BY transactions.currency_code, SUM(transactions.amount_minor) DESC, categories.name`,
        params,
      );
      return rows.map(({ total, ...row }) => ({ ...row, totalMinor: exactTotal(total) }));
    },

    async daily(filter) {
      const { where, params } = await whereTransactions(db, filter);
      const rows = await db.getAll<{ currencyCode: string; date: string; income: string; expense: string }>(
        `SELECT currency_code AS currencyCode, transaction_date AS date, ${INCOME_AND_EXPENSE}
         FROM transactions ${where}
         GROUP BY currency_code, transaction_date ORDER BY currency_code, transaction_date`,
        params,
      );
      return rows.map(({ currencyCode, date, income, expense }) => ({
        currencyCode,
        date,
        incomeMinor: exactTotal(income),
        expenseMinor: exactTotal(expense),
      }));
    },

    async currencies() {
      const rows = await db.getAll<{ code: string }>(
        'SELECT DISTINCT currency_code AS code FROM transactions ORDER BY currency_code',
      );
      return rows.map(({ code }) => code);
    },
  };
}
