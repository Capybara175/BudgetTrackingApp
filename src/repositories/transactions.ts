import type { Database, SqlExecutor } from '../db/database.ts';
import { NotFoundError, ValidationError } from '../domain/errors.ts';
import { checkTransactionInput, type TransactionInput, type TransactionIssue } from '../domain/transaction-input.ts';
import { plainText } from '../domain/search.ts';
import type { TransactionFilter, TransactionSort } from '../domain/transaction-filter.ts';
import type { Transaction } from '../domain/types.ts';
import { whereTransactions } from './filter-sql.ts';
import { newId } from './helpers.ts';

export interface TransactionsRepository {
  /** Throws `ValidationError`, listing every problem, if the input is not acceptable. */
  create(input: TransactionInput): Promise<Transaction>;
  getById(id: string): Promise<Transaction | null>;
  /**
   * Newest date first unless told otherwise; within a day, most recently added first. Amounts are
   * only compared within a currency, so each currency is listed on its own. Throws `ValidationError`
   * for a bad filter.
   */
  list(filter?: TransactionFilter, sort?: TransactionSort): Promise<Transaction[]>;
  /** Replaces all editable fields. Throws `NotFoundError` or `ValidationError`. */
  update(id: string, input: TransactionInput): Promise<Transaction>;
  /** Permanent. Throws `NotFoundError` if there is nothing to delete. */
  delete(id: string): Promise<void>;
}

const SELECT = `
  SELECT id, amount_minor AS amountMinor, type, currency_code AS currencyCode,
         transaction_date AS transactionDate, category_id AS categoryId, account_id AS accountId,
         note, created_at AS createdAt, updated_at AS updatedAt
  FROM transactions`;

// rowid grows with each insert, which settles ties within the same millisecond.
const NEWEST = 'transaction_date DESC, created_at DESC, rowid DESC';
const ORDER_BY: Record<TransactionSort, string> = {
  newest: NEWEST,
  oldest: 'transaction_date, created_at, rowid',
  largest: `currency_code, amount_minor DESC, ${NEWEST}`,
  smallest: `currency_code, amount_minor, ${NEWEST}`,
  name: NEWEST, // Then sorted by `sortByName`.
};

export function createTransactionsRepository(
  db: Database,
  now: () => Date = () => new Date(),
): TransactionsRepository {
  return {
    create: (input) =>
      db.transaction(async (tx) => {
        assertNoIssues(await findTransactionIssues(tx, input));
        const id = await insertTransaction(tx, input, now().toISOString());
        return getExisting(tx, id);
      }),

    getById: (id) => find(db, id),

    async list(filter = {}, sort = 'newest') {
      const { where, params } = await whereTransactions(db, filter);
      const transactions = await db.getAll<Transaction>(`${SELECT} ${where} ORDER BY ${ORDER_BY[sort]}`, params);
      return sort === 'name' ? sortByName(db, transactions) : transactions;
    },

    update: (id, input) =>
      db.transaction(async (tx) => {
        assertNoIssues(await findTransactionIssues(tx, input, await getExisting(tx, id)));
        await tx.run(
          `UPDATE transactions
           SET amount_minor = ?, type = ?, currency_code = ?, transaction_date = ?, category_id = ?,
               account_id = ?, note = ?, updated_at = ?
           WHERE id = ?`,
          [...editableValues(input), now().toISOString(), id],
        );
        return getExisting(tx, id);
      }),

    async delete(id) {
      const { changes } = await db.run('DELETE FROM transactions WHERE id = ?', [id]);
      if (changes === 0) throw new NotFoundError('transaction');
    },
  };
}

/** Keeps the given order for equal names. In JavaScript because SQLite only ignores case for A to Z. */
async function sortByName(db: SqlExecutor, transactions: Transaction[]): Promise<Transaction[]> {
  const categories = await db.getAll<{ id: string; name: string }>('SELECT id, name FROM categories');
  const categoryNames = new Map(categories.map(({ id, name }) => [id, name]));
  return transactions
    .map((transaction) => ({
      transaction,
      name: plainText(transaction.note ?? categoryNames.get(transaction.categoryId) ?? ''),
    }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map(({ transaction }) => transaction);
}

const find = (db: SqlExecutor, id: string) => db.getFirst<Transaction>(`${SELECT} WHERE id = ?`, [id]);

async function getExisting(db: SqlExecutor, id: string): Promise<Transaction> {
  const transaction = await find(db, id);
  if (!transaction) throw new NotFoundError('transaction');
  return transaction;
}

/** In the column order shared by the INSERT and UPDATE statements in this file. */
const editableValues = (input: TransactionInput) => [
  input.amountMinor,
  input.type,
  input.currencyCode,
  input.transactionDate,
  input.categoryId,
  input.accountId ?? null,
  input.note?.trim() || null,
];

/** Inserts input that has already been checked, and returns the new id. */
export async function insertTransaction(tx: SqlExecutor, input: TransactionInput, timestamp: string): Promise<string> {
  const id = await newId(tx);
  await tx.run(
    `INSERT INTO transactions (amount_minor, type, currency_code, transaction_date, category_id,
                               account_id, note, updated_at, id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [...editableValues(input), timestamp, id, timestamp],
  );
  return id;
}

/** `current` is the stored version when editing: it may keep a category or account archived since. */
export async function findTransactionIssues(
  tx: SqlExecutor,
  input: TransactionInput,
  current?: Transaction,
): Promise<TransactionIssue[]> {
  const issues: TransactionIssue[] = checkTransactionInput(input);

  const category = await tx.getFirst<{ type: string; isArchived: number }>(
    'SELECT type, is_archived AS isArchived FROM categories WHERE id = ?',
    [input.categoryId],
  );
  if (!category) {
    issues.push({ field: 'categoryId', message: 'Choose a category' });
  } else if (category.isArchived && input.categoryId !== current?.categoryId) {
    issues.push({ field: 'categoryId', message: 'This category is archived' });
  } else if (category.type !== input.type && !issues.some((issue) => issue.field === 'type')) {
    issues.push({ field: 'categoryId', message: `Choose an ${input.type} category` });
  }

  if (input.accountId != null) {
    const account = await tx.getFirst<{ currencyCode: string; isArchived: number }>(
      'SELECT currency_code AS currencyCode, is_archived AS isArchived FROM accounts WHERE id = ?',
      [input.accountId],
    );
    if (!account) {
      issues.push({ field: 'accountId', message: 'Choose an account' });
    } else if (account.isArchived && input.accountId !== current?.accountId) {
      issues.push({ field: 'accountId', message: 'This account is archived' });
    } else if (account.currencyCode !== input.currencyCode) {
      issues.push({ field: 'accountId', message: 'The account uses a different currency' });
    }
  }

  return issues;
}

function assertNoIssues(issues: TransactionIssue[]): void {
  if (issues.length > 0) throw new ValidationError(issues);
}
