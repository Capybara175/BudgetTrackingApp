import type { Database, SqlExecutor } from '../db/database.ts';
import { isSupportedCurrency } from '../domain/currency.ts';
import { InUseError, NotFoundError, ValidationError, type FieldIssue } from '../domain/errors.ts';
import { ACCOUNT_TYPES, type Account } from '../domain/types.ts';
import { exactTotal, nameProblem, newId } from './helpers.ts';

export type AccountInput = Pick<Account, 'name' | 'accountType' | 'currencyCode' | 'openingBalanceMinor'>;

export interface AccountWithBalance extends Account {
  /** Opening balance plus income minus expenses, including any dated in the future. */
  balanceMinor: number;
  /** What savings goals that are not completed have set aside here. It is still part of the balance. */
  setAsideMinor: number;
  /** Balance minus what is set aside; negative when more is set aside than the account holds. */
  availableMinor: number;
}

export interface AccountsRepository {
  /** Every account, by name, with archived ones last. */
  list(): Promise<AccountWithBalance[]>;
  create(input: AccountInput): Promise<AccountWithBalance>;
  /** Replaces all editable fields. The currency can only change while nothing uses the account. */
  update(id: string, input: AccountInput): Promise<AccountWithBalance>;
  /**
   * Archived accounts stay on past transactions but cannot be chosen for new ones.
   * Refused while a recurring transaction uses it, since that would keep adding new ones, and
   * while a savings goal sets money aside in it.
   */
  setArchived(id: string, isArchived: boolean): Promise<void>;
  /** Permanent. Refused while any transaction or savings goal uses the account. */
  delete(id: string): Promise<void>;
}

type AccountRow = Omit<Account, 'isArchived'> & { isArchived: number; balance: string; setAside: string };

export function createAccountsRepository(db: Database, now: () => Date = () => new Date()): AccountsRepository {
  return {
    list: () => listAccounts(db),

    create: (input) =>
      db.transaction(async (tx) => {
        assertNoIssues(await check(tx, input));
        return getExisting(tx, await insertAccount(tx, input, now().toISOString()));
      }),

    update: (id, input) =>
      db.transaction(async (tx) => {
        const current = await getExisting(tx, id);
        const issues = await check(tx, input, id);
        const isInUse = async () => (await isUsed(tx, id)) || (await isRecurring(tx, id)) || (await hasGoal(tx, id));
        if (input.currencyCode !== current.currencyCode && (await isInUse())) {
          issues.push({ field: 'currencyCode', message: 'The currency cannot change once the account is in use' });
        }
        assertNoIssues(issues);
        await tx.run(
          `UPDATE accounts SET name = ?, account_type = ?, currency_code = ?, opening_balance_minor = ?, updated_at = ?
           WHERE id = ?`,
          [...editableValues(input), now().toISOString(), id],
        );
        return getExisting(tx, id);
      }),

    setArchived: (id, isArchived) =>
      db.transaction(async (tx) => {
        if (isArchived) {
          await assertNotRecurring(tx, id);
          if (await hasGoal(tx, id, "AND status <> 'completed'")) {
            throw new InUseError('A savings goal uses this account. Complete it or choose another account for it first');
          }
        }
        const { changes } = await tx.run('UPDATE accounts SET is_archived = ?, updated_at = ? WHERE id = ?', [
          isArchived ? 1 : 0,
          now().toISOString(),
          id,
        ]);
        if (changes === 0) throw new NotFoundError('account');
      }),

    delete: (id) =>
      db.transaction(async (tx) => {
        await getExisting(tx, id);
        await assertNotRecurring(tx, id);
        if (await isUsed(tx, id)) throw new InUseError('Transactions use this account. Archive it instead');
        if (await hasGoal(tx, id)) throw new InUseError('A savings goal uses this account. Archive it instead');
        await tx.run('DELETE FROM accounts WHERE id = ?', [id]);
      }),
  };
}

/** In the column order shared by the INSERT and UPDATE statements in this file. */
const editableValues = (input: AccountInput) => [
  input.name.trim(),
  input.accountType,
  input.currencyCode,
  input.openingBalanceMinor,
];

/** Inserts input that has already been checked, and returns the new id. */
export async function insertAccount(tx: SqlExecutor, input: AccountInput, timestamp: string): Promise<string> {
  const id = await newId(tx);
  await tx.run(
    `INSERT INTO accounts (name, account_type, currency_code, opening_balance_minor, updated_at, id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [...editableValues(input), timestamp, id, timestamp],
  );
  return id;
}

export async function listAccounts(db: SqlExecutor): Promise<AccountWithBalance[]> {
  // Every transaction of an account has the account's currency, so this never mixes currencies.
  const rows = await db.getAll<AccountRow>(
    `SELECT id, name, account_type AS accountType, currency_code AS currencyCode,
            opening_balance_minor AS openingBalanceMinor, is_archived AS isArchived,
            created_at AS createdAt, updated_at AS updatedAt,
            CAST(opening_balance_minor + COALESCE((
              SELECT SUM(CASE WHEN type = 'income' THEN amount_minor ELSE -amount_minor END)
              FROM transactions WHERE account_id = accounts.id
            ), 0) AS TEXT) AS balance,
            CAST(COALESCE((
              SELECT SUM(CASE WHEN type = 'contribution' THEN amount_minor ELSE -amount_minor END)
              FROM savings_entries WHERE goal_id IN (
                SELECT id FROM savings_goals WHERE account_id = accounts.id AND status <> 'completed'
              )
            ), 0) AS TEXT) AS setAside
     FROM accounts ORDER BY is_archived, name COLLATE NOCASE`,
  );
  return rows.map(({ balance, setAside, ...row }) => {
    const balanceMinor = exactTotal(balance);
    const setAsideMinor = exactTotal(setAside);
    return {
      ...row,
      isArchived: row.isArchived === 1,
      balanceMinor,
      setAsideMinor,
      availableMinor: balanceMinor - setAsideMinor,
    };
  });
}

async function getExisting(db: SqlExecutor, id: string): Promise<AccountWithBalance> {
  const account = (await listAccounts(db)).find((item) => item.id === id);
  if (!account) throw new NotFoundError('account');
  return account;
}

const isUsed = async (db: SqlExecutor, id: string) =>
  (await db.getFirst('SELECT 1 AS used FROM transactions WHERE account_id = ? LIMIT 1', [id])) !== null;

type AccountIssue = FieldIssue<keyof AccountInput>;

async function check(db: SqlExecutor, input: AccountInput, ownId?: string): Promise<AccountIssue[]> {
  const issues: AccountIssue[] = [];
  const nameMessage = nameProblem(input.name, (await listAccounts(db)).filter((account) => account.id !== ownId));
  if (nameMessage) issues.push({ field: 'name', message: nameMessage });
  if (!ACCOUNT_TYPES.includes(input.accountType)) {
    issues.push({ field: 'accountType', message: 'Choose an account type' });
  }
  if (!isSupportedCurrency(input.currencyCode)) {
    issues.push({ field: 'currencyCode', message: 'Enter a supported currency code, such as PHP' });
  }
  if (!Number.isSafeInteger(input.openingBalanceMinor)) {
    issues.push({ field: 'openingBalanceMinor', message: 'Opening balance must be a whole number of minor units' });
  }
  return issues;
}

function assertNoIssues(issues: AccountIssue[]): void {
  if (issues.length > 0) throw new ValidationError(issues);
}

const isRecurring = async (db: SqlExecutor, id: string) =>
  (await db.getFirst('SELECT 1 AS used FROM recurring_transactions WHERE account_id = ? LIMIT 1', [id])) !== null;

/** `condition` is fixed SQL that narrows down which goals count. */
const hasGoal = async (db: SqlExecutor, id: string, condition = '') =>
  (await db.getFirst(`SELECT 1 AS used FROM savings_goals WHERE account_id = ? ${condition} LIMIT 1`, [id])) !== null;

async function assertNotRecurring(db: SqlExecutor, id: string): Promise<void> {
  if (await isRecurring(db, id)) throw new InUseError('A recurring transaction uses this account. Stop that first');
}
