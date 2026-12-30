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

export interface RecurringChanges extends Omit<RecurringInput, 'startDate'> {
  /** Null, or the date it already has, keeps the current pattern of dates. Any other date starts a new one. */
  nextDate: IsoDate | null;
}

export interface RecurringWithNext extends RecurringTransaction {
  /** Date of the next transaction to be added, or null once the end date has passed. */
  nextDate: IsoDate | null;
}

export interface RecurringRepository {
  /** In the order they were created. */
  list(): Promise<RecurringWithNext[]>;
  /** Only saves the schedule; call `addDue` to add anything already due. */
  create(input: RecurringInput): Promise<RecurringWithNext>;
  /** Saves the schedule together with everything already due: both are saved, or neither. */
  start(input: RecurringInput): Promise<{ recurring: RecurringWithNext; added: number }>;
  /**
   * Replaces all fields, for the future only: what is already due is first added as it was, and the
   * next date is always after today. So no date is added twice, and none is filled in afterwards.
   */
  update(id: string, input: RecurringChanges): Promise<RecurringWithNext>;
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

    create: (input) => db.transaction((tx) => insertRecurring(tx, input, now())),

    start: (input) =>
      db.transaction(async (tx) => {
        const { id } = await insertRecurring(tx, input, now());
        const added = await addDueFor(tx, id, now());
        return { recurring: await getExisting(tx, id), added };
      }),

    update: (id, input) =>
      db.transaction(async (tx) => {
        await addDueFor(tx, id, now());
        const current = await getExisting(tx, id);
        const { issues, startDate, addedCount } = await checkChanges(tx, input, current, toIsoDate(now()));
        if (issues.length > 0) throw new ValidationError(issues);
        await tx.run(
          `UPDATE recurring_transactions
           SET amount_minor = ?, type = ?, currency_code = ?, category_id = ?, account_id = ?, note = ?,
               frequency = ?, start_date = ?, end_date = ?, added_count = ?, updated_at = ?
           WHERE id = ?`,
          [
            input.amountMinor,
            input.type,
            input.currencyCode,
            input.categoryId,
            input.accountId,
            input.note?.trim() || null,
            input.frequency,
            startDate,
            input.endDate,
            addedCount,
            now().toISOString(),
            id,
          ],
        );
        return getExisting(tx, id);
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

async function insertRecurring(tx: SqlExecutor, input: RecurringInput, now: Date): Promise<RecurringWithNext> {
  const issues = await check(tx, input, toIsoDate(now));
  if (issues.length > 0) throw new ValidationError(issues);
  const id = await newId(tx);
  const timestamp = now.toISOString();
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
  return getExisting(tx, id);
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

async function getExisting(db: SqlExecutor, id: string): Promise<RecurringWithNext> {
  const recurring = await find(db, id);
  if (!recurring) throw new NotFoundError('recurring transaction');
  return withNext(recurring);
}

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
  return [...issues, ...checkEnd(input.endDate, isStartValid ? occurrenceDate(input.startDate, input.frequency, 0) : null)];
}

/** `firstDate` is the first date on which something is added, or null if it is not known. */
function checkEnd(
  endDate: IsoDate | null,
  firstDate: IsoDate | null,
  tooEarly = 'The end date is before the first date',
): FieldIssue[] {
  if (endDate === null) return [];
  if (!isIsoDate(endDate)) {
    return [{ field: 'endDate', message: 'Enter the end date as a real date, YYYY-MM-DD' }];
  }
  if (firstDate !== null && endDate < firstDate) {
    return [{ field: 'endDate', message: tooEarly }];
  }
  return [];
}

const TOO_EARLY = 'The end date is before the date from which it repeats. To stop it now, delete it: what it added stays';

/** Also works out where the dates are counted from after the change. Call it when nothing is due. */
async function checkChanges(tx: SqlExecutor, input: RecurringChanges, current: RecurringWithNext, today: IsoDate) {
  // Any real date will do, because the dates are checked below.
  const issues: FieldIssue[] = await findTransactionIssues(tx, { ...input, transactionDate: today });
  if (!FREQUENCIES.includes(input.frequency)) issues.push({ field: 'frequency', message: 'Choose how often it repeats' });

  const { nextDate, frequency, endDate } = input;
  let { startDate, addedCount } = current;
  if (frequency === current.frequency && (nextDate === null || nextDate === current.nextDate)) {
    // Moving the end date of one that had ended must not fill in the time since then.
    while (occurrenceDate(startDate, frequency, addedCount) <= today) addedCount += 1;
    issues.push(...checkEnd(endDate, occurrenceDate(startDate, frequency, 0), TOO_EARLY));
    return { issues, startDate, addedCount };
  }

  // Can be after today if the phone has since moved to an earlier time zone.
  const latest = addedCount > 0 ? occurrenceDate(startDate, current.frequency, addedCount - 1) : today;
  if (nextDate === null || !isIsoDate(nextDate)) {
    issues.push({ field: 'nextDate', message: 'Enter the next date as a real date, YYYY-MM-DD' });
  } else if (nextDate <= today || nextDate <= latest) {
    issues.push({ field: 'nextDate', message: 'The next date must be after today and after the last one added' });
  } else {
    startDate = nextDate;
    addedCount = 0;
  }
  issues.push(...checkEnd(endDate, addedCount === 0 ? occurrenceDate(startDate, frequency, 0) : null, TOO_EARLY));
  return { issues, startDate, addedCount };
}
