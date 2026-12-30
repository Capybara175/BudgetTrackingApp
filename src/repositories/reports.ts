import type { SqlExecutor } from '../db/database.ts';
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

/** All figures are per currency. Nothing here adds or converts between currencies. */
export interface ReportsRepository {
  /** One entry per currency that has matching transactions, by currency code. */
  totals(filter: TransactionFilter): Promise<CurrencyTotals[]>;
  /** Expenses only. By currency code, then largest total first. */
  spendingByCategory(filter: TransactionFilter): Promise<CategorySpending[]>;
  /** Codes of all currencies that any transaction uses, in order. */
  currencies(): Promise<string[]>;
}

export function createReportsRepository(db: SqlExecutor): ReportsRepository {
  return {
    async totals(filter) {
      const { where, params } = await whereTransactions(db, filter);
      const rows = await db.getAll<{ currencyCode: string; income: string; expense: string }>(
        `SELECT currency_code AS currencyCode,
                CAST(SUM(CASE WHEN type = 'income' THEN amount_minor ELSE 0 END) AS TEXT) AS income,
                CAST(SUM(CASE WHEN type = 'expense' THEN amount_minor ELSE 0 END) AS TEXT) AS expense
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

    async currencies() {
      const rows = await db.getAll<{ code: string }>(
        'SELECT DISTINCT currency_code AS code FROM transactions ORDER BY currency_code',
      );
      return rows.map(({ code }) => code);
    },
  };
}
