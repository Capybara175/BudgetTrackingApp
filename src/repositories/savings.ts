import type { Database, SqlExecutor } from '../db/database.ts';
import { isSupportedCurrency } from '../domain/currency.ts';
import { isIsoDate, toIsoDate } from '../domain/date.ts';
import { InUseError, NotFoundError, ValidationError, type FieldIssue } from '../domain/errors.ts';
import { boxAmount, boxTarget, MAX_BOXES } from '../domain/savings.ts';
import {
  ENTRY_TYPES,
  type Account,
  type GoalStatus,
  type IsoDate,
  type SavingsEntry,
  type SavingsGoal,
} from '../domain/types.ts';
import { listAccounts } from './accounts.ts';
import { exactTotal, nameProblem, newId } from './helpers.ts';

/** Either a target amount, or boxes that add up to one. */
export type GoalPlan = { targetMinor: number } | { boxStepMinor: number; boxCount: number };

export interface GoalInput extends Pick<SavingsGoal, 'name' | 'currencyCode' | 'accountId' | 'targetDate'> {
  plan: GoalPlan;
}

export type EntryInput = Pick<SavingsEntry, 'type' | 'amountMinor' | 'entryDate' | 'note'>;

export interface GoalWithProgress extends SavingsGoal {
  /** Contributions minus withdrawals. */
  savedMinor: number;
  /** In ascending order. */
  filledBoxes: number[];
  entryCount: number;
}

/**
 * Savings are money set aside inside an account. Nothing here adds transactions or changes a
 * balance, so savings are never counted as income or expenses.
 */
export interface SavingsRepository {
  /** Active goals first, then paused and completed ones, each by name. */
  list(): Promise<GoalWithProgress[]>;
  create(input: GoalInput): Promise<GoalWithProgress>;
  /** Replaces all editable fields. The currency and the boxes can only change while there are no entries. */
  update(id: string, input: GoalInput): Promise<GoalWithProgress>;
  /** Completing a goal stops setting its money aside. */
  setStatus(id: string, status: GoalStatus): Promise<void>;
  /** Permanent, including its entries. */
  delete(id: string): Promise<void>;
  /** Newest first. */
  entries(goalId: string): Promise<SavingsEntry[]>;
  /** Refused if it would withdraw more than was saved. */
  addEntry(goalId: string, input: EntryInput): Promise<void>;
  /** Contributes the amount of one box. Each box can be filled once. */
  fillBox(goalId: string, boxNumber: number, entryDate: IsoDate, note?: string | null): Promise<void>;
  /** For correcting mistakes. Opens the box again if the entry filled one. */
  deleteEntry(id: string): Promise<void>;
}

type GoalRow = SavingsGoal & { saved: string; entryCount: number };
type SavingsIssue = FieldIssue;

export function createSavingsRepository(db: Database, now: () => Date = () => new Date()): SavingsRepository {
  /** Saves one entry whose goal is open for it. */
  async function insertEntry(
    tx: SqlExecutor,
    goal: GoalWithProgress,
    input: EntryInput,
    boxNumber: number | null,
  ): Promise<void> {
    assertNotCompleted(goal);
    if (goal.status === 'paused' && input.type === 'contribution') {
      throw new InUseError('This goal is paused. Resume it first');
    }
    const issues = checkEntry(input, toIsoDate(now()));
    if (issues.length === 0 && input.type === 'withdrawal' && input.amountMinor > goal.savedMinor) {
      issues.push({ field: 'amountMinor', message: 'You cannot withdraw more than you saved' });
    }
    assertNoIssues(issues);
    const timestamp = now().toISOString();
    await tx.run(
      `INSERT INTO savings_entries (id, goal_id, type, amount_minor, entry_date, box_number, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        await newId(tx),
        goal.id,
        input.type,
        input.amountMinor,
        input.entryDate,
        boxNumber,
        input.note?.trim() || null,
        timestamp,
        timestamp,
      ],
    );
    await assertTotalsFit(tx);
  }

  return {
    list: () => listGoals(db),

    create: (input) =>
      db.transaction(async (tx) => {
        assertNoIssues(await checkGoal(tx, input, null));
        const id = await newId(tx);
        const timestamp = now().toISOString();
        await tx.run(
          `INSERT INTO savings_goals (name, currency_code, account_id, target_minor, target_date, box_step_minor,
                                      box_count, updated_at, id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [...editableValues(input), timestamp, id, timestamp],
        );
        return getGoal(tx, id);
      }),

    update: (id, input) =>
      db.transaction(async (tx) => {
        assertNoIssues(await checkGoal(tx, input, await getGoal(tx, id)));
        await tx.run(
          `UPDATE savings_goals SET name = ?, currency_code = ?, account_id = ?, target_minor = ?, target_date = ?,
                                    box_step_minor = ?, box_count = ?, updated_at = ?
           WHERE id = ?`,
          [...editableValues(input), now().toISOString(), id],
        );
        await assertTotalsFit(tx);
        return getGoal(tx, id);
      }),

    setStatus: (id, status) =>
      db.transaction(async (tx) => {
        const goal = await getGoal(tx, id);
        const account = await findAccount(tx, goal.accountId);
        if (status !== 'completed' && account?.isArchived) {
          throw new InUseError('Its account is archived. Restore the account first, or choose another one');
        }
        await tx.run('UPDATE savings_goals SET status = ?, updated_at = ? WHERE id = ?', [
          status,
          now().toISOString(),
          id,
        ]);
        await assertTotalsFit(tx);
      }),

    delete: (id) =>
      db.transaction(async (tx) => {
        await tx.run('DELETE FROM savings_entries WHERE goal_id = ?', [id]);
        const { changes } = await tx.run('DELETE FROM savings_goals WHERE id = ?', [id]);
        if (changes === 0) throw new NotFoundError('savings goal');
      }),

    entries: (goalId) =>
      db.getAll<SavingsEntry>(
        `${SELECT_ENTRY} WHERE goal_id = ? ORDER BY entry_date DESC, created_at DESC, rowid DESC`,
        [goalId],
      ),

    addEntry: (goalId, input) =>
      db.transaction(async (tx) => insertEntry(tx, await getGoal(tx, goalId), input, null)),

    fillBox: (goalId, boxNumber, entryDate, note = null) =>
      db.transaction(async (tx) => {
        const goal = await getGoal(tx, goalId);
        const { boxStepMinor, boxCount } = goal;
        if (
          boxStepMinor === null ||
          boxCount === null ||
          !Number.isInteger(boxNumber) ||
          boxNumber < 1 ||
          boxNumber > boxCount
        ) {
          throw new ValidationError([{ field: 'boxNumber', message: 'This goal does not have that box' }]);
        }
        if (goal.filledBoxes.includes(boxNumber)) {
          throw new ValidationError([{ field: 'boxNumber', message: 'This box is already filled' }]);
        }
        const amountMinor = boxAmount(boxStepMinor, boxNumber);
        await insertEntry(tx, goal, { type: 'contribution', amountMinor, entryDate, note }, boxNumber);
      }),

    deleteEntry: (id) =>
      db.transaction(async (tx) => {
        const entry = await tx.getFirst<SavingsEntry>(`${SELECT_ENTRY} WHERE id = ?`, [id]);
        if (!entry) throw new NotFoundError('savings entry');
        const goal = await getGoal(tx, entry.goalId);
        assertNotCompleted(goal);
        if (entry.type === 'contribution' && entry.amountMinor > goal.savedMinor) {
          throw new InUseError('Deleting this would bring the saved amount below zero. Delete a withdrawal first');
        }
        await tx.run('DELETE FROM savings_entries WHERE id = ?', [id]);
        await assertTotalsFit(tx);
      }),
  };
}

const SELECT_ENTRY = `
  SELECT id, goal_id AS goalId, type, amount_minor AS amountMinor, entry_date AS entryDate,
         box_number AS boxNumber, note, created_at AS createdAt, updated_at AS updatedAt
  FROM savings_entries`;

async function listGoals(db: SqlExecutor): Promise<GoalWithProgress[]> {
  // One statement, so that the amounts and the boxes are always read at the same moment.
  const rows = await db.getAll<GoalRow & { boxes: string | null }>(
    `SELECT id, name, currency_code AS currencyCode, account_id AS accountId, target_minor AS targetMinor,
            target_date AS targetDate, box_step_minor AS boxStepMinor, box_count AS boxCount, status,
            created_at AS createdAt, updated_at AS updatedAt,
            CAST(COALESCE((
              SELECT SUM(CASE WHEN type = 'contribution' THEN amount_minor ELSE -amount_minor END)
              FROM savings_entries WHERE goal_id = savings_goals.id
            ), 0) AS TEXT) AS saved,
            (SELECT COUNT(*) FROM savings_entries WHERE goal_id = savings_goals.id) AS entryCount,
            (SELECT group_concat(box_number) FROM savings_entries WHERE goal_id = savings_goals.id) AS boxes
     FROM savings_goals
     ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END, name COLLATE NOCASE`,
  );
  return rows.map(({ saved, boxes, ...row }) => ({
    ...row,
    savedMinor: exactTotal(saved),
    filledBoxes: boxes === null ? [] : boxes.split(',').map(Number).sort((a, b) => a - b),
  }));
}

async function getGoal(db: SqlExecutor, id: string): Promise<GoalWithProgress> {
  const goal = (await listGoals(db)).find((item) => item.id === id);
  if (!goal) throw new NotFoundError('savings goal');
  return goal;
}

/** Reads every total, which throws if one became too large. Otherwise no screen could show it again. */
async function assertTotalsFit(tx: SqlExecutor): Promise<void> {
  await listGoals(tx);
  await listAccounts(tx);
}

/** In the column order shared by the INSERT and UPDATE statements in this file. */
function editableValues({ name, currencyCode, accountId, targetDate, plan }: GoalInput) {
  const hasBoxes = 'boxCount' in plan;
  return [
    name.trim(),
    currencyCode,
    accountId,
    hasBoxes ? boxTarget(plan.boxStepMinor, plan.boxCount) : plan.targetMinor,
    targetDate,
    hasBoxes ? plan.boxStepMinor : null,
    hasBoxes ? plan.boxCount : null,
  ];
}

const findAccount = async (db: SqlExecutor, id: string | null): Promise<Account | undefined> =>
  id === null ? undefined : (await listAccounts(db)).find((account) => account.id === id);

const isPositive = (value: number) => Number.isSafeInteger(value) && value > 0;

/** `current` is the goal being edited, or null for a new one. */
async function checkGoal(
  db: SqlExecutor,
  input: GoalInput,
  current: GoalWithProgress | null,
): Promise<SavingsIssue[]> {
  const issues: SavingsIssue[] = [];
  const others = (await listGoals(db)).filter((goal) => goal.id !== current?.id);
  const nameMessage = nameProblem(input.name, others.map(({ name }) => ({ name, isArchived: false })));
  if (nameMessage) issues.push({ field: 'name', message: nameMessage });

  const isLocked = current !== null && current.entryCount > 0;
  if (!isSupportedCurrency(input.currencyCode)) {
    issues.push({ field: 'currencyCode', message: 'Enter a supported currency code, such as PHP' });
  } else if (isLocked && input.currencyCode !== current.currencyCode) {
    issues.push({ field: 'currencyCode', message: 'The currency cannot change once saving has started' });
  }

  if (input.accountId !== null) {
    const account = await findAccount(db, input.accountId);
    if (!account || (account.isArchived && input.accountId !== current?.accountId)) {
      issues.push({ field: 'accountId', message: 'Choose an account that is not archived' });
    } else if (account.currencyCode !== input.currencyCode) {
      issues.push({ field: 'accountId', message: 'The account must use the same currency as the goal' });
    }
  }
  if (input.targetDate !== null && !isIsoDate(input.targetDate)) {
    issues.push({ field: 'targetDate', message: 'Enter the target date as a real date, YYYY-MM-DD' });
  }

  const planIssues = checkPlan(input.plan);
  const { boxStepMinor, boxCount } = 'boxCount' in input.plan ? input.plan : { boxStepMinor: null, boxCount: null };
  if (
    planIssues.length === 0 &&
    isLocked &&
    (boxStepMinor !== current.boxStepMinor || boxCount !== current.boxCount)
  ) {
    planIssues.push({ field: 'boxCount', message: 'The boxes cannot change once saving has started' });
  }
  return [...issues, ...planIssues];
}

function checkPlan(plan: GoalPlan): SavingsIssue[] {
  if (!('boxCount' in plan)) {
    return isPositive(plan.targetMinor)
      ? []
      : [{ field: 'targetMinor', message: 'The target must be a whole number of minor units above zero' }];
  }
  const issues: SavingsIssue[] = [];
  if (!isPositive(plan.boxStepMinor)) {
    issues.push({ field: 'boxStepMinor', message: 'The first box must be a whole number of minor units above zero' });
  }
  if (!isPositive(plan.boxCount) || plan.boxCount > MAX_BOXES) {
    issues.push({ field: 'boxCount', message: `Enter how many boxes there are, from 1 to ${MAX_BOXES}` });
  }
  if (issues.length === 0 && !Number.isSafeInteger(boxTarget(plan.boxStepMinor, plan.boxCount))) {
    issues.push({ field: 'boxStepMinor', message: 'The boxes add up to too much' });
  }
  return issues;
}

function checkEntry(input: EntryInput, today: IsoDate): SavingsIssue[] {
  const issues: SavingsIssue[] = [];
  if (!isPositive(input.amountMinor)) {
    issues.push({ field: 'amountMinor', message: 'Amount must be a whole number of minor units above zero' });
  }
  if (!ENTRY_TYPES.includes(input.type)) {
    issues.push({ field: 'type', message: 'Choose contribution or withdrawal' });
  }
  if (!isIsoDate(input.entryDate)) {
    issues.push({ field: 'entryDate', message: 'Enter a real date as YYYY-MM-DD' });
  } else if (input.entryDate > today) {
    issues.push({ field: 'entryDate', message: 'The date cannot be in the future' });
  }
  return issues;
}

function assertNoIssues(issues: SavingsIssue[]): void {
  if (issues.length > 0) throw new ValidationError(issues);
}

function assertNotCompleted(goal: SavingsGoal): void {
  if (goal.status === 'completed') throw new InUseError('This goal is completed. Reopen it first');
}
