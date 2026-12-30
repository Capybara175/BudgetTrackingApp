import type { Database, SqlExecutor } from '../db/database.ts';
import { isSupportedCurrency } from '../domain/currency.ts';
import { parseCsv, protectText, toCsv, unprotectText } from '../domain/csv.ts';
import { isIsoDate } from '../domain/date.ts';
import { ValidationError } from '../domain/errors.ts';
import { formatAmount, parseAmount } from '../domain/money.ts';
import type { Account, Category, TransactionType } from '../domain/types.ts';
import { insertAccount, listAccounts } from './accounts.ts';
import { insertCategory, listCategories } from './categories.ts';
import { nameKey } from './helpers.ts';
import { insertTransaction } from './transactions.ts';

export interface ImportPreview {
  newTransactions: number;
  /** Rows skipped because the same transaction is already stored. */
  duplicates: number;
  newCategories: Pick<Category, 'name' | 'type'>[];
  newAccounts: Pick<Account, 'name' | 'currencyCode'>[];
  /** Nothing can be imported until these are fixed. Row 1 is the header. */
  problems: { row: number; message: string }[];
}

export interface CsvRepository {
  /** All transactions, oldest first. Not a full backup: see README. */
  exportAll(): Promise<{ text: string; count: number }>;
  /** Works out what `import` would do, without changing anything. */
  preview(text: string): Promise<ImportPreview>;
  /** Imports everything or, if there is any problem, nothing. */
  import(text: string): Promise<ImportPreview>;
}

const REQUIRED = ['date', 'type', 'amount', 'currency', 'category'] as const;
const COLUMNS = [...REQUIRED, 'account', 'note'] as const;
type Column = (typeof COLUMNS)[number];

/** A transaction as it appears in a file: with names instead of ids. */
interface Entry {
  date: string;
  type: TransactionType;
  amountMinor: number;
  currencyCode: string;
  category: string;
  account: string | null;
  note: string | null;
}

export function createCsvRepository(db: Database, now: () => Date = () => new Date()): CsvRepository {
  return {
    async exportAll() {
      const entries = await listEntries(db);
      const rows = entries.map((entry) => [
        entry.date,
        entry.type,
        formatAmount(entry.amountMinor, entry.currencyCode),
        entry.currencyCode,
        protectText(entry.category),
        protectText(entry.account ?? ''),
        protectText(entry.note ?? ''),
      ]);
      return { text: toCsv([COLUMNS, ...rows]), count: entries.length };
    },

    preview: (text) => db.transaction(async (tx) => (await plan(tx, text)).preview),

    import: (text) =>
      db.transaction(async (tx) => {
        // Planned again here, because the data may have changed since the preview.
        const { entries, preview, categoryIds, accountIds } = await plan(tx, text);
        if (preview.problems.length > 0) {
          throw new ValidationError(
            preview.problems.map(({ row, message }) => ({ field: 'file', message: `Row ${row}: ${message}` })),
          );
        }
        const timestamp = now().toISOString();
        for (const category of preview.newCategories) {
          categoryIds.set(categoryKey(category.type, category.name), await insertCategory(tx, category, timestamp));
        }
        for (const account of preview.newAccounts) {
          const input = { ...account, accountType: 'other' as const, openingBalanceMinor: 0 };
          accountIds.set(nameKey(account.name), await insertAccount(tx, input, timestamp));
        }
        for (const entry of entries) {
          const categoryId = categoryIds.get(categoryKey(entry.type, entry.category));
          const accountId = entry.account === null ? null : accountIds.get(nameKey(entry.account));
          if (categoryId === undefined || accountId === undefined) throw new Error('Import plan is incomplete');
          await insertTransaction(
            tx,
            {
              amountMinor: entry.amountMinor,
              type: entry.type,
              currencyCode: entry.currencyCode,
              transactionDate: entry.date,
              categoryId,
              accountId,
              note: entry.note,
            },
            timestamp,
          );
        }
        return preview;
      }),
  };
}

const listEntries = (db: SqlExecutor) =>
  db.getAll<Entry>(
    `SELECT transactions.transaction_date AS date, transactions.type AS type,
            transactions.amount_minor AS amountMinor, transactions.currency_code AS currencyCode,
            categories.name AS category, accounts.name AS account, transactions.note AS note
     FROM transactions
     JOIN categories ON categories.id = transactions.category_id
     LEFT JOIN accounts ON accounts.id = transactions.account_id
     ORDER BY transactions.transaction_date, transactions.created_at, transactions.rowid`,
  );

const categoryKey = (type: TransactionType, name: string) => `${type}:${nameKey(name)}`;

const entryKey = (entry: Entry) =>
  JSON.stringify([
    entry.date,
    entry.type,
    entry.amountMinor,
    entry.currencyCode,
    nameKey(entry.category),
    entry.account === null ? null : nameKey(entry.account),
    entry.note,
  ]);

async function plan(db: SqlExecutor, text: string) {
  const { header, rows } = readTable(text);
  const categories = await listCategories(db);
  const accounts = await listAccounts(db);
  const categoryByKey = new Map(categories.map((category) => [categoryKey(category.type, category.name), category]));
  const accountByKey = new Map<string, Pick<Account, 'name' | 'currencyCode' | 'isArchived'>>(
    accounts.map((account) => [nameKey(account.name), account]),
  );

  // How many of each identical transaction are stored. Each one excuses a single identical row, so
  // repeating an import adds nothing while two equal purchases in one file are both kept.
  const stored = new Map<string, number>();
  for (const entry of await listEntries(db)) stored.set(entryKey(entry), (stored.get(entryKey(entry)) ?? 0) + 1);

  const entries: Entry[] = [];
  const newCategories = new Map<string, Pick<Category, 'name' | 'type'>>();
  const newAccounts = new Map<string, Pick<Account, 'name' | 'currencyCode'>>();
  const preview: ImportPreview = { newTransactions: 0, duplicates: 0, newCategories: [], newAccounts: [], problems: [] };

  rows.forEach((cells, index) => {
    if (cells.every((cell) => cell.trim() === '')) return;
    const report = (message: string) => preview.problems.push({ row: index + 2, message });
    if (cells.length !== header.length) {
      report(`Has ${cells.length} columns instead of ${header.length}`);
      return;
    }
    const entry = readEntry((column) => cells[header.indexOf(column)] ?? '', report);
    if (!entry) return;

    const key = entryKey(entry);
    const remaining = stored.get(key) ?? 0;
    if (remaining > 0) {
      stored.set(key, remaining - 1);
      preview.duplicates += 1;
      return;
    }

    const category = categoryByKey.get(categoryKey(entry.type, entry.category));
    if (category?.isArchived) {
      report('This category is archived. Restore it first');
      return;
    }
    const accountKey = entry.account === null ? null : nameKey(entry.account);
    const account = accountKey === null ? undefined : (accountByKey.get(accountKey) ?? newAccounts.get(accountKey));
    if (account && 'isArchived' in account && account.isArchived) {
      report('This account is archived. Restore it first');
      return;
    }
    if (account && account.currencyCode !== entry.currencyCode) {
      report('The account uses a different currency');
      return;
    }

    if (!category) {
      const newKey = categoryKey(entry.type, entry.category);
      if (!newCategories.has(newKey)) newCategories.set(newKey, { name: entry.category, type: entry.type });
    }
    if (entry.account !== null && accountKey !== null && !account) {
      newAccounts.set(accountKey, { name: entry.account, currencyCode: entry.currencyCode });
    }
    entries.push(entry);
  });

  preview.newTransactions = entries.length;
  preview.newCategories = [...newCategories.values()];
  preview.newAccounts = [...newAccounts.values()];
  return {
    entries,
    preview,
    categoryIds: new Map(categories.map((category) => [categoryKey(category.type, category.name), category.id])),
    accountIds: new Map(accounts.map((account) => [nameKey(account.name), account.id])),
  };
}

function readTable(text: string): { header: string[]; rows: string[][] } {
  const [first = [], ...rows] = parseCsv(text);
  const header = first.map((name) => name.trim().toLowerCase());
  if (!REQUIRED.every((column) => header.includes(column))) {
    throw new ValidationError([
      { field: 'file', message: `The first row must have these comma-separated columns: ${REQUIRED.join(', ')}` },
    ]);
  }
  return { header, rows };
}

/** Reports every problem in the row, and returns null if there was any. */
function readEntry(cell: (column: Column) => string, report: (message: string) => void): Entry | null {
  let isValid = true;
  const fail = (message: string) => {
    isValid = false;
    report(message);
  };
  const textOf = (column: Column) => unprotectText(cell(column)).trim();

  const date = cell('date').trim();
  if (!isIsoDate(date)) fail('The date must be a real date as YYYY-MM-DD');
  const type = cell('type').trim().toLowerCase();
  if (type !== 'income' && type !== 'expense') fail('The type must be income or expense');
  const category = textOf('category');
  if (!category) fail('The category is missing');

  const currencyCode = cell('currency').trim().toUpperCase();
  let amountMinor = 0;
  if (!isSupportedCurrency(currencyCode)) {
    fail('The currency code is not supported');
  } else {
    try {
      amountMinor = parseAmount(cell('amount'), currencyCode);
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      fail(error.message);
    }
  }
  if (!isValid || (type !== 'income' && type !== 'expense')) return null;
  return {
    date,
    type,
    amountMinor,
    currencyCode,
    category,
    account: textOf('account') || null,
    note: textOf('note') || null,
  };
}
