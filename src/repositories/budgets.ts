import type { Database, SqlExecutor } from '../db/database.ts';
import type { CategoryLimit } from '../domain/budgets.ts';
import { isSupportedCurrency } from '../domain/currency.ts';
import { isIsoDate } from '../domain/date.ts';
import { NotFoundError, ValidationError, type FieldIssue } from '../domain/errors.ts';
import type { Budget } from '../domain/types.ts';
import { listCategories } from './categories.ts';
import { exactTotal, newId } from './helpers.ts';
import { createReportsRepository } from './reports.ts';

export type BudgetInput = Pick<Budget, 'currencyCode' | 'startDate' | 'endDate' | 'limitMinor'>;

export interface BudgetCategory extends CategoryLimit {
  name: string;
  isArchived: boolean;
  spentMinor: number;
  /** Negative when more was spent than the limit. */
  remainingMinor: number;
}

export interface BudgetWithProgress extends Budget {
  /** All expenses in the period and currency, whatever their category or account. */
  spentMinor: number;
  /** Negative when more was spent than the limit. */
  remainingMinor: number;
  /** What the category limits add up to. */
  allocatedMinor: number;
  /** Spent in categories that have no limit of their own. */
  otherSpentMinor: number;
  /** Categories with a limit of their own, by name. */
  categories: BudgetCategory[];
}

/** Spending is always calculated from the transactions, so it can never disagree with them. */
export interface BudgetsRepository {
  /** Newest period first. */
  list(): Promise<BudgetWithProgress[]>;
  /** Refused if there already is a budget for this period and currency. */
  create(input: BudgetInput, categories?: readonly CategoryLimit[]): Promise<BudgetWithProgress>;
  /** The currency never changes, because the limits would then mean different amounts. */
  update(id: string, input: Omit<BudgetInput, 'currencyCode'>): Promise<BudgetWithProgress>;
  /** Replaces all category limits. Together they cannot be more than the overall limit. */
  allocate(id: string, categories: readonly CategoryLimit[]): Promise<BudgetWithProgress>;
  /** Permanent. Transactions stay. */
  delete(id: string): Promise<void>;
}

export function createBudgetsRepository(db: Database, now: () => Date = () => new Date()): BudgetsRepository {
  return {
    // One transaction, so that limits and spending are read at the same moment.
    list: () => db.transaction(listBudgets),

    create: (input, categories = []) =>
      db.transaction(async (tx) => {
        assertNoIssues(await checkBudget(tx, input, null));
        const id = await newId(tx);
        const timestamp = now().toISOString();
        await tx.run(
          `INSERT INTO budgets (id, currency_code, start_date, end_date, limit_minor, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [id, input.currencyCode, input.startDate, input.endDate, input.limitMinor, timestamp, timestamp],
        );
        await replaceLimits(tx, await getBudget(tx, id), categories);
        return getBudget(tx, id);
      }),

    update: (id, { startDate, endDate, limitMinor }) =>
      db.transaction(async (tx) => {
        const current = await getBudget(tx, id);
        const input = { currencyCode: current.currencyCode, startDate, endDate, limitMinor };
        const issues = await checkBudget(tx, input, current);
        if (isPositive(limitMinor) && limitMinor < current.allocatedMinor) {
          issues.push({ field: 'limitMinor', message: 'The category limits add up to more than this. Lower them first' });
        }
        assertNoIssues(issues);
        await tx.run('UPDATE budgets SET start_date = ?, end_date = ?, limit_minor = ?, updated_at = ? WHERE id = ?', [
          startDate,
          endDate,
          limitMinor,
          now().toISOString(),
          id,
        ]);
        return getBudget(tx, id);
      }),

    allocate: (id, categories) =>
      db.transaction(async (tx) => {
        await replaceLimits(tx, await getBudget(tx, id), categories);
        await tx.run('UPDATE budgets SET updated_at = ? WHERE id = ?', [now().toISOString(), id]);
        return getBudget(tx, id);
      }),

    delete: (id) =>
      db.transaction(async (tx) => {
        await tx.run('DELETE FROM budget_categories WHERE budget_id = ?', [id]);
        const { changes } = await tx.run('DELETE FROM budgets WHERE id = ?', [id]);
        if (changes === 0) throw new NotFoundError('budget');
      }),
  };
}

async function listBudgets(db: SqlExecutor): Promise<BudgetWithProgress[]> {
  const budgets = await db.getAll<Budget>(
    `SELECT id, currency_code AS currencyCode, start_date AS startDate, end_date AS endDate,
            limit_minor AS limitMinor, created_at AS createdAt, updated_at AS updatedAt
     FROM budgets ORDER BY start_date DESC, end_date DESC, currency_code`,
  );
  const limits = await db.getAll<CategoryLimit & { budgetId: string; name: string; isArchived: number }>(
    `SELECT budget_id AS budgetId, category_id AS categoryId, limit_minor AS limitMinor, name,
            is_archived AS isArchived
     FROM budget_categories JOIN categories ON categories.id = category_id
     ORDER BY name COLLATE NOCASE`,
  );
  const reports = createReportsRepository(db);

  const result: BudgetWithProgress[] = [];
  for (const budget of budgets) {
    const { currencyCode, startDate, endDate, limitMinor } = budget;
    // The same report as everywhere else, so that a budget always agrees with the totals.
    const spending = await reports.spendingByCategory({ from: startDate, to: endDate, currencyCode });
    const spentIn = new Map(spending.map(({ categoryId, totalMinor }) => [categoryId, totalMinor]));
    const categories = limits
      .filter(({ budgetId }) => budgetId === budget.id)
      .map(({ budgetId: _, isArchived, ...limit }) => {
        const spentMinor = spentIn.get(limit.categoryId) ?? 0;
        return {
          ...limit,
          isArchived: isArchived === 1,
          spentMinor,
          remainingMinor: limit.limitMinor - spentMinor,
        };
      });
    const spentMinor = sum(spending.map(({ totalMinor }) => totalMinor));
    result.push({
      ...budget,
      spentMinor,
      remainingMinor: limitMinor - spentMinor,
      allocatedMinor: sum(categories.map((category) => category.limitMinor)),
      otherSpentMinor: spentMinor - sum(categories.map((category) => category.spentMinor)),
      categories,
    });
  }
  return result;
}

/** Throws if the total is too large to be exact. */
const sum = (amounts: readonly number[]) =>
  exactTotal(String(amounts.reduce((total, amount) => total + BigInt(amount), 0n)));

async function getBudget(db: SqlExecutor, id: string): Promise<BudgetWithProgress> {
  const budget = (await listBudgets(db)).find((item) => item.id === id);
  if (!budget) throw new NotFoundError('budget');
  return budget;
}

async function replaceLimits(
  tx: SqlExecutor,
  budget: BudgetWithProgress,
  limits: readonly CategoryLimit[],
): Promise<void> {
  assertNoIssues(await checkLimits(tx, budget, limits));
  await tx.run('DELETE FROM budget_categories WHERE budget_id = ?', [budget.id]);
  for (const { categoryId, limitMinor } of limits) {
    await tx.run(
      "INSERT INTO budget_categories (budget_id, category_id, category_type, limit_minor) VALUES (?, ?, 'expense', ?)",
      [budget.id, categoryId, limitMinor],
    );
  }
}

const isPositive = (value: number) => Number.isSafeInteger(value) && value > 0;

/** `current` is the budget being edited, or null for a new one. */
async function checkBudget(db: SqlExecutor, input: BudgetInput, current: Budget | null): Promise<FieldIssue[]> {
  const issues: FieldIssue[] = [];
  if (!isPositive(input.limitMinor)) {
    issues.push({ field: 'limitMinor', message: 'The limit must be a whole number of minor units above zero' });
  }
  if (!isSupportedCurrency(input.currencyCode)) {
    issues.push({ field: 'currencyCode', message: 'Enter a supported currency code, such as PHP' });
  }
  const isStartValid = isIsoDate(input.startDate);
  if (!isStartValid) {
    issues.push({ field: 'startDate', message: 'Enter the first day as a real date, YYYY-MM-DD' });
  }
  if (!isIsoDate(input.endDate)) {
    issues.push({ field: 'endDate', message: 'Enter the last day as a real date, YYYY-MM-DD' });
  } else if (isStartValid && input.endDate < input.startDate) {
    issues.push({ field: 'endDate', message: 'The last day is before the first day' });
  }
  if (issues.length > 0) return issues;

  const same = await db.getFirst<{ id: string }>(
    'SELECT id FROM budgets WHERE currency_code = ? AND start_date = ? AND end_date = ?',
    [input.currencyCode, input.startDate, input.endDate],
  );
  if (same && same.id !== current?.id) {
    issues.push({ field: 'startDate', message: 'There already is a budget for this period and currency' });
  }
  return issues;
}

async function checkLimits(
  db: SqlExecutor,
  budget: BudgetWithProgress,
  limits: readonly CategoryLimit[],
): Promise<FieldIssue[]> {
  const issue = (message: string): FieldIssue[] => [{ field: 'categories', message }];
  const categories = new Map((await listCategories(db)).map((category) => [category.id, category]));
  const kept = new Set(budget.categories.map(({ categoryId }) => categoryId));

  if (new Set(limits.map(({ categoryId }) => categoryId)).size !== limits.length) {
    return issue('Each category can have only one limit');
  }
  for (const { categoryId, limitMinor } of limits) {
    const category = categories.get(categoryId);
    if (!category || category.type !== 'expense') return issue('Choose expense categories only');
    if (category.isArchived && !kept.has(categoryId)) return issue('An archived category cannot get a limit');
    if (!isPositive(limitMinor)) return issue('A category limit must be above zero. Leave it blank for no limit');
  }
  const allocated = limits.reduce((total, { limitMinor }) => total + BigInt(limitMinor), 0n);
  if (allocated > BigInt(budget.limitMinor)) {
    return issue('The category limits add up to more than the overall limit');
  }
  return [];
}

function assertNoIssues(issues: FieldIssue[]): void {
  if (issues.length > 0) throw new ValidationError(issues);
}
