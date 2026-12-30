import type { Database, SqlExecutor } from '../db/database.ts';
import { isIsoDate, toIsoDate } from '../domain/date.ts';
import { NotFoundError, ValidationError, type FieldIssue } from '../domain/errors.ts';
import { occurrenceDate } from '../domain/recurrence.ts';
import { FREQUENCIES, type IsoDate, type RecurringTransaction } from '../domain/types.ts';
import { newId } from './helpers.ts';
import { findTransactionIssues, insertTransaction } from './transactions.ts';

export type RecurringInput = Pick<
  RecurringTransaction,
  | 'amountMinor'
  | 'type'
  | 'currencyCode'
  | 'categoryId'
  | 'accountId'
  | 'note'
  | 'frequency'
  | 'startDate'
  | 'endDate'
>;

export interface RecurringWithNext extends RecurringTransaction {
  /** Date of the next transaction to be added, or null once the end date has passed. */
  nextDate: IsoDate | null;
}

export interface RecurringRepository {
  /** In the order they were created. */
  list(): Promise<RecurringWithNext[]>;
  /** Only saves the schedule; call `addDue` to add anything already due. */
  create(input: RecurringInput): Promise<RecurringWithNext>;
  /** Stops the schedule. Transactions it already added stay. */
  delete(id: string): Promise<void>;
  /**
   * Adds every transaction due up to and including today, and returns how many were added.
   * Safe to call at any time: each occurrence is added exactly once.
   */
  addDue(): Promise<number>;
}

const SELECT = `
  SELECT id, amount_minor AS amountMinor, type, currency_code AS currencyCode, category_id AS categoryId,
         account_id AS accountId, note, frequency, start_date AS startDate, end_date AS endDate,
         added_count AS addedCount, created_at AS createdAt, updated_at AS updatedAt
  FROM recurring_transactions`;

export function createRecurringRepository(db: Database, now: () => Date = () => new Date()): RecurringRepository {
  return {
    list: async () => (await db.getAll<RecurringTransaction>(`${SELECT} ORDER BY created_at, rowid`)).map(withNext),

    create: (input) =>
      db.transaction(async (tx) => {
        const issues = await check(tx, input, toIsoDate(now()));
        if (issues.length > 0) throw new ValidationError(issues);
        const id = await newId(tx);
        const timestamp = now().toISOString();
        await tx.run(
          `INSERT INTO recurring_transactions (id, amount_minor, type, currency_code, category_id, account_id, note,
                                               frequency, start_date, end_date, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            input.amountMinor,
            input.type,
            input.currencyCode,
            input.categoryId,
            input.accountId,
            input.note?.trim() || null,
            input.frequency,
            input.startDate,
            input.endDate,
            timestamp,
            timestamp,
          ],
        );
        const created = await find(tx, id);
        if (!created) throw new NotFoundError('recurring transaction');
        return withNext(created);
      }),

    async delete(id) {
      const { changes } = await db.run('DELETE FROM recurring_transactions WHERE id = ?', [id]);
      if (changes === 0) throw new NotFoundError('recurring transaction');
    },

    async addDue() {
      let added = 0;
      for (const { id } of await db.getAll<{ id: string }>('SELECT id FROM recurring_transactions')) {
        added += await db.transaction((tx) => addDueFor(tx, id, now()));
      }
      return added;
    },
  };
}

/**
 * The new transactions and the counter commit together, and the counter is read inside the same
 * database transaction. That is what guarantees that nothing is added twice or skipped.
 */
async function addDueFor(tx: SqlExecutor, id: string, now: Date): Promise<number> {
  const recurring = await find(tx, id);
  if (!recurring) return 0; // Stopped since the list was read.
  const today = toIsoDate(now);
  const timestamp = now.toISOString();
  let { addedCount } = recurring;
  for (;;) {
    const { nextDate } = withNext({ ...recurring, addedCount });
    if (nextDate === null || nextDate > today) break;
    await insertTransaction(tx, { ...recurring, transactionDate: nextDate }, timestamp);
    addedCount += 1;
  }
  const added = addedCount - recurring.addedCount;
  if (added > 0) {
    await tx.run('UPDATE recurring_transactions SET added_count = ?, updated_at = ? WHERE id = ?', [
      addedCount,
      timestamp,
      id,
    ]);
  }
  return added;
}

const find = (db: SqlExecutor, id: string) => db.getFirst<RecurringTransaction>(`${SELECT} WHERE id = ?`, [id]);

function withNext(recurring: RecurringTransaction): RecurringWithNext {
  const date = occurrenceDate(recurring.startDate, recurring.frequency, recurring.addedCount);
  return { ...recurring, nextDate: recurring.endDate !== null && date > recurring.endDate ? null : date };
}

async function check(tx: SqlExecutor, input: RecurringInput, today: IsoDate): Promise<FieldIssue[]> {
  // The start date stands in for the transaction date, and is reported under its own name.
  const issues: FieldIssue[] = (await findTransactionIssues(tx, { ...input, transactionDate: input.startDate })).map(
    (issue) => (issue.field === 'transactionDate' ? { ...issue, field: 'startDate' } : issue),
  );
  if (!FREQUENCIES.includes(input.frequency)) issues.push({ field: 'frequency', message: 'Choose how often it repeats' });

  const isStartValid = isIsoDate(input.startDate);
  // A mistyped year would otherwise add years of transactions at once.
  if (isStartValid && input.startDate < occurrenceDate(today, 'yearly', -1)) {
    issues.push({ field: 'startDate', message: 'The start date cannot be more than a year ago' });
  }
  if (input.endDate !== null && !isIsoDate(input.endDate)) {
    issues.push({ field: 'endDate', message: 'Enter the end date as a real date, YYYY-MM-DD' });
  } else if (input.endDate !== null && isStartValid && input.endDate < input.startDate) {
    issues.push({ field: 'endDate', message: 'The end date is before the start date' });
  }
  return issues;
}
