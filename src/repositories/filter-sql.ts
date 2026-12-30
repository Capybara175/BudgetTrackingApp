import type { SqlValue } from '../db/database.ts';
import { assertValidFilter, type TransactionFilter } from '../domain/transaction-filter.ts';

/**
 * Builds the WHERE clause shared by the list and the totals, so that they always agree.
 * The SQL is assembled only from the fixed text below; every value is a bound parameter.
 */
export function whereTransactions(filter: TransactionFilter): { where: string; params: SqlValue[] } {
  assertValidFilter(filter);
  const conditions: [sql: string, value: string | undefined][] = [
    ['transactions.transaction_date >= ?', filter.from],
    ['transactions.transaction_date <= ?', filter.to],
    ['transactions.type = ?', filter.type],
    ['transactions.category_id = ?', filter.categoryId],
    ['transactions.account_id = ?', filter.accountId],
    ['transactions.currency_code = ?', filter.currencyCode],
  ];
  const sql: string[] = ['1 = 1'];
  const params: SqlValue[] = [];
  for (const [condition, value] of conditions) {
    if (value === undefined) continue;
    sql.push(condition);
    params.push(value);
  }
  return { where: `WHERE ${sql.join(' AND ')}`, params };
}
