import type { SqlExecutor, SqlValue } from '../db/database.ts';
import { textMatcher } from '../domain/search.ts';
import { assertValidFilter, type TransactionFilter } from '../domain/transaction-filter.ts';

/**
 * Builds the WHERE clause shared by the list and the totals, so that they always agree.
 * The SQL is assembled only from the fixed text below; every value is a bound parameter.
 */
export async function whereTransactions(
  db: SqlExecutor,
  filter: TransactionFilter,
): Promise<{ where: string; params: SqlValue[] }> {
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
  if (filter.search?.trim()) {
    sql.push(`(transactions.category_id IN (SELECT value FROM json_each(?))
               OR transactions.account_id IN (SELECT value FROM json_each(?))
               OR transactions.note IN (SELECT value FROM json_each(?)))`);
    params.push(...(await findMatches(db, filter.search)));
  }
  return { where: `WHERE ${sql.join(' AND ')}`, params };
}

/** Matching category ids, account ids and notes, each as a JSON list. */
async function findMatches(db: SqlExecutor, search: string): Promise<string[]> {
  const matches = textMatcher(search);
  const lists = [
    'SELECT id AS value, name AS text FROM categories',
    'SELECT id AS value, name AS text FROM accounts',
    'SELECT DISTINCT note AS value, note AS text FROM transactions WHERE note IS NOT NULL',
  ];
  const found: string[] = [];
  for (const sql of lists) {
    const rows = await db.getAll<{ value: string; text: string }>(sql);
    found.push(JSON.stringify(rows.filter(({ text }) => matches(text)).map(({ value }) => value)));
  }
  return found;
}
