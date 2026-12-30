import type { Database, SqlExecutor, SqlValue } from '../db/database.ts';
import { isSupportedCurrency } from '../domain/currency.ts';
import { ValidationError } from '../domain/errors.ts';
import { nameKey } from './helpers.ts';

/**
 * Everything the app stores, parents before the tables that refer to them. A test compares this
 * with the real schema. When a migration changes it, increase `VERSION` and convert older files.
 */
export const BACKUP_COLUMNS = {
  categories: ['id', 'name', 'type', 'is_built_in', 'is_archived', 'created_at', 'updated_at'],
  accounts: [
    'id',
    'name',
    'account_type',
    'currency_code',
    'opening_balance_minor',
    'is_archived',
    'created_at',
    'updated_at',
  ],
  transactions: [
    'id',
    'amount_minor',
    'type',
    'currency_code',
    'transaction_date',
    'category_id',
    'account_id',
    'note',
    'created_at',
    'updated_at',
  ],
  recurring_transactions: [
    'id',
    'amount_minor',
    'type',
    'currency_code',
    'category_id',
    'account_id',
    'note',
    'frequency',
    'start_date',
    'end_date',
    'added_count',
    'created_at',
    'updated_at',
  ],
  savings_goals: [
    'id',
    'name',
    'currency_code',
    'account_id',
    'target_minor',
    'target_date',
    'box_step_minor',
    'box_count',
    'status',
    'created_at',
    'updated_at',
  ],
  savings_entries: [
    'id',
    'goal_id',
    'type',
    'amount_minor',
    'entry_date',
    'box_number',
    'note',
    'created_at',
    'updated_at',
  ],
  budgets: ['id', 'currency_code', 'start_date', 'end_date', 'limit_minor', 'created_at', 'updated_at'],
  budget_categories: ['budget_id', 'category_id', 'category_type', 'limit_minor'],
  settings: [
    'id',
    'preferred_currency_code',
    'month_start_day',
    'first_day_of_week',
    'number_format',
    'hides_zero_decimals',
    'appearance',
    'language',
    'hides_amounts',
    'uses_haptics',
    'reminds_of_due',
    'due_reminder_time',
    'reminds_daily',
    'daily_reminder_time',
  ],
} as const;

type Table = keyof typeof BACKUP_COLUMNS;
const TABLES = Object.keys(BACKUP_COLUMNS) as Table[];
type Row = Record<string, SqlValue>;

const FORMAT = 'budget-tracker-backup';
const VERSION = 7;

interface Backup {
  createdAt: string;
  tables: Record<Table, Row[]>;
}

export interface BackupPreview {
  createdAt: string;
  transactions: number;
  accounts: number;
  categories: number;
  recurring: number;
  goals: number;
  budgets: number;
  /** Transactions now in the app, which restoring would remove. */
  replacedTransactions: number;
}

export interface BackupRepository {
  /** The whole database as JSON text. It is not encrypted. */
  create(): Promise<string>;
  /** Tries the file out and describes it, without changing anything. Throws `ValidationError` if it is not usable. */
  preview(text: string): Promise<BackupPreview>;
  /** Replaces all data with the backup or, if anything is wrong with it, changes nothing. */
  restore(text: string): Promise<void>;
}

export function createBackupRepository(db: Database, now: () => Date = () => new Date()): BackupRepository {
  return {
    create: () =>
      // One transaction, so that all tables are read at the same moment.
      db.transaction(async (tx) => {
        const tables: Partial<Record<Table, Row[]>> = {};
        for (const table of TABLES) {
          // Row order settles the order of transactions added at the same instant.
          tables[table] = await tx.getAll<Row>(`SELECT ${BACKUP_COLUMNS[table].join(', ')} FROM ${table} ORDER BY rowid`);
        }
        return JSON.stringify({ format: FORMAT, version: VERSION, createdAt: now().toISOString(), tables });
      }),

    async preview(text) {
      const { createdAt, tables } = readBackup(text);
      await tryOut(db, tables);
      const current = await db.getFirst<{ count: number }>('SELECT COUNT(*) AS count FROM transactions');
      return {
        createdAt,
        transactions: tables.transactions.length,
        accounts: tables.accounts.length,
        categories: tables.categories.length,
        recurring: tables.recurring_transactions.length,
        goals: tables.savings_goals.length,
        budgets: tables.budgets.length,
        replacedTransactions: current?.count ?? 0,
      };
    },

    async restore(text) {
      const { tables } = readBackup(text);
      await db.transaction((tx) => replaceAll(tx, tables));
    },
  };
}

async function replaceAll(tx: SqlExecutor, tables: Backup['tables']): Promise<void> {
  for (const table of [...TABLES].reverse()) await tx.run(`DELETE FROM ${table}`);
  for (const table of TABLES) await insertRows(tx, table, tables[table]);
}

/** Restores and then always rolls back, so that a bad file is found before the user confirms. */
async function tryOut(db: Database, tables: Backup['tables']): Promise<void> {
  const undo = new Error('Undo the trial restore');
  try {
    await db.transaction(async (tx) => {
      await replaceAll(tx, tables);
      throw undo;
    });
  } catch (error) {
    if (error !== undo) throw error;
  }
}

/** The schema's own rules do most of the checking: types, amounts, dates and references. */
async function insertRows(tx: SqlExecutor, table: Table, rows: Row[]): Promise<void> {
  // Table and column names come only from `BACKUP_COLUMNS`; every value is a bound parameter.
  const columns = BACKUP_COLUMNS[table];
  const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
  for (const row of rows) {
    try {
      await tx.run(sql, columns.map((column) => row[column] ?? null));
    } catch (error) {
      // SQLite's wording when a value breaks a rule. Anything else, such as a full phone, is not
      // the file's fault, and saying so could make the user throw away a good backup.
      if (error instanceof Error && /constraint failed|cannot store/i.test(error.message)) throw damaged(error);
      throw refuse('The backup could not be restored, perhaps because the phone is full. Nothing was changed', error);
    }
  }
}

const refuse = (message: string, cause?: unknown) =>
  Object.assign(new ValidationError([{ field: 'file', message }]), { cause });
const damaged = (cause?: unknown) => refuse('This backup file is damaged. Nothing was changed', cause);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function readBackup(text: string): Backup {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    // Handled below. The parser's own message could quote the file, so it is not passed on.
  }
  if (!isObject(file) || file.format !== FORMAT) throw refuse('This is not a Budget Tracker backup file, or it is incomplete');
  if (typeof file.version === 'number' && file.version > VERSION) {
    throw refuse('This backup was made by a newer version of the app. Update the app first');
  }
  const { createdAt, version } = file;
  const isKnown = typeof version === 'number' && Number.isInteger(version) && version >= 1;
  if (!isKnown || typeof createdAt !== 'string' || !isObject(file.tables)) throw damaged();
  if (Number.isNaN(Date.parse(createdAt))) throw damaged();

  const tables = upgrade(file.tables, version);
  const rowsOf = (table: Table): Row[] => {
    const rows = tables[table];
    if (!Array.isArray(rows) || !rows.every((row) => isRow(row, table))) throw damaged();
    return rows;
  };
  const backup: Backup = {
    createdAt,
    tables: {
      categories: rowsOf('categories'),
      accounts: rowsOf('accounts'),
      transactions: rowsOf('transactions'),
      recurring_transactions: rowsOf('recurring_transactions'),
      savings_goals: rowsOf('savings_goals'),
      savings_entries: rowsOf('savings_entries'),
      budgets: rowsOf('budgets'),
      budget_categories: rowsOf('budget_categories'),
      settings: rowsOf('settings'),
    },
  };
  checkBeyondSchema(backup.tables);
  return backup;
}

const NEW_IN_VERSION_3 = { month_start_day: 1, first_day_of_week: 1 };
const NEW_IN_VERSION_6 = {
  number_format: 'plain',
  hides_zero_decimals: 0,
  appearance: 'system',
  language: 'en',
  hides_amounts: 0,
  uses_haptics: 1,
};
const NEW_IN_VERSION_7 = {
  reminds_of_due: 0,
  due_reminder_time: '09:00',
  reminds_daily: 0,
  daily_reminder_time: '20:00',
};

/** Fills in what did not exist yet when an older version of the app made the file. */
function upgrade(tables: Record<string, unknown>, version: number): Record<string, unknown> {
  const upgraded = { ...tables };
  if (version < 2) Object.assign(upgraded, { savings_goals: [], savings_entries: [] });
  if (version < 4) Object.assign(upgraded, { budgets: [], budget_categories: [] });
  // Version 5 only added the frequency "workday", which older versions of the app do not know.
  if (version < 7 && Array.isArray(tables.settings)) {
    const added = {
      ...(version < 3 ? NEW_IN_VERSION_3 : {}),
      ...(version < 6 ? NEW_IN_VERSION_6 : {}),
      ...NEW_IN_VERSION_7,
    };
    upgraded.settings = tables.settings.map((row: unknown) => (isObject(row) ? { ...row, ...added } : row));
  }
  return upgraded;
}

function isRow(row: unknown, table: Table): row is Row {
  return (
    isObject(row) &&
    BACKUP_COLUMNS[table].every((column) => {
      const value = row[column];
      return value === null || typeof value === 'string' || typeof value === 'number';
    })
  );
}

/** Rules that the repositories enforce but the database schema cannot. */
function checkBeyondSchema(tables: Backup['tables']): void {
  const currencies = [
    ...[
      ...tables.accounts,
      ...tables.transactions,
      ...tables.recurring_transactions,
      ...tables.savings_goals,
      ...tables.budgets,
    ].map((row) => row.currency_code),
    ...tables.settings.map((row) => row.preferred_currency_code).filter((code) => code !== null),
  ];
  // Checked once per distinct code, because there can be many thousands of rows.
  if (![...new Set(currencies)].every((code) => isSupportedCurrency(String(code)))) throw damaged();

  const isUnique = (keys: string[]) => new Set(keys).size === keys.length;
  if (!isUnique(tables.categories.map((row) => `${row.type}:${nameKey(String(row.name))}`))) throw damaged();
  if (!isUnique(tables.accounts.map((row) => nameKey(String(row.name))))) throw damaged();
  if (!isUnique(tables.savings_goals.map((row) => nameKey(String(row.name))))) throw damaged();
  if (tables.settings.length !== 1) throw damaged();
  checkSavings(tables);
  checkBudgets(tables);
}

function checkBudgets(tables: Backup['tables']): void {
  const left = new Map(tables.budgets.map(({ id, limit_minor }) => [id, limit_minor]));
  for (const { budget_id, limit_minor } of tables.budget_categories) {
    const available = left.get(budget_id ?? null);
    // Subtracting keeps the numbers small enough to be exact.
    if (typeof available !== 'number' || typeof limit_minor !== 'number' || limit_minor > available) throw damaged();
    left.set(budget_id ?? null, available - limit_minor);
  }
}

function checkSavings(tables: Backup['tables']): void {
  const goals = new Map(tables.savings_goals.map((goal) => [goal.id, goal]));
  const saved = new Map<SqlValue | undefined, bigint>();
  for (const { goal_id, type, amount_minor, box_number } of tables.savings_entries) {
    const goal = goals.get(goal_id ?? null);
    if (!goal || !Number.isSafeInteger(amount_minor)) throw damaged();
    if (typeof box_number === 'number') {
      const isInChallenge = typeof goal.box_count === 'number' && box_number <= goal.box_count;
      if (!isInChallenge || amount_minor !== Number(goal.box_step_minor) * box_number) throw damaged();
    }
    const amount = BigInt(Number(amount_minor));
    saved.set(goal_id, (saved.get(goal_id) ?? 0n) + (type === 'contribution' ? amount : -amount));
  }
  // The app refuses to show larger totals, so accepting one would leave a screen that cannot open.
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  const setAside = new Map<SqlValue, bigint>();
  for (const { id, account_id, status } of tables.savings_goals) {
    const total = saved.get(id) ?? 0n;
    if (total < 0n || total > max) throw damaged();
    if (typeof account_id !== 'string' || status === 'completed') continue;
    const accountTotal = (setAside.get(account_id) ?? 0n) + total;
    if (accountTotal > max) throw damaged();
    setAside.set(account_id, accountTotal);
  }
}
