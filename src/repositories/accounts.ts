import type { Database, SqlExecutor } from '../db/database.ts';
import { isSupportedCurrency } from '../domain/currency.ts';
import { InUseError, NotFoundError, ValidationError, type FieldIssue } from '../domain/errors.ts';
import { ACCOUNT_TYPES, type Account } from '../domain/types.ts';
import { exactTotal, nameProblem, newId } from './helpers.ts';

export type AccountInput = Pick<Account, 'name' | 'accountType' | 'currencyCode' | 'openingBalanceMinor'>;

export interface AccountWithBalance extends Account {
  /** Opening balance plus income minus expenses, including any dated in the future. */
  balanceMinor: number;
}

export interface AccountsRepository {
  /** Every account, by name, with archived ones last. */
  list(): Promise<AccountWithBalance[]>;
  create(input: AccountInput): Promise<AccountWithBalance>;
  /** Replaces all editable fields. The currency can only change while no transaction uses the account. */
  update(id: string, input: AccountInput): Promise<AccountWithBalance>;
  /** Archived accounts stay on past transactions but cannot be chosen for new ones. */
  setArchived(id: string, isArchived: boolean): Promise<void>;
  /** Permanent. Refused while any transaction uses the account. */
  delete(id: string): Promise<void>;
}

type AccountRow = Omit<Account, 'isArchived'> & { isArchived: number; balance: string };

export function createAccountsRepository(db: Database, now: () => Date = () => new Date()): AccountsRepository {
  return {
    list: () => listAll(db),

    create: (input) =>
      db.transaction(async (tx) => {
        assertNoIssues(await check(tx, input));
        const id = await newId(tx);
        const timestamp = now().toISOString();
        await tx.run(
          `INSERT INTO accounts (name, account_type, currency_code, opening_balance_minor, updated_at, id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [...editableValues(input), timestamp, id, timestamp],
        );
        return getExisting(tx, id);
      }),

    update: (id, input) =>
      db.transaction(async (tx) => {
        const current = await getExisting(tx, id);
        const issues = await check(tx, input, id);
        if (input.currencyCode !== current.currencyCode && (await isUsed(tx, id))) {
          issues.push({ field: 'currencyCode', message: 'The currency cannot change once the account has transactions' });
        }
        assertNoIssues(issues);
        await tx.run(
          `UPDATE accounts SET name = ?, account_type = ?, currency_code = ?, opening_balance_minor = ?, updated_at = ?
           WHERE id = ?`,
          [...editableValues(input), now().toISOString(), id],
        );
        return getExisting(tx, id);
      }),

    async setArchived(id, isArchived) {
      const { changes } = await db.run('UPDATE accounts SET is_archived = ?, updated_at = ? WHERE id = ?', [
        isArchived ? 1 : 0,
        now().toISOString(),
        id,
      ]);
      if (changes === 0) throw new NotFoundError('account');
    },

    delete: (id) =>
      db.transaction(async (tx) => {
        await getExisting(tx, id);
        if (await isUsed(tx, id)) throw new InUseError('Transactions use this account. Archive it instead');
        await tx.run('DELETE FROM accounts WHERE id = ?', [id]);
      }),
  };
}

/** In the column order shared by the INSERT and UPDATE statements above. */
const editableValues = (input: AccountInput) => [
  input.name.trim(),
  input.accountType,
  input.currencyCode,
  input.openingBalanceMinor,
];

async function listAll(db: SqlExecutor): Promise<AccountWithBalance[]> {
  // Every transaction of an account has the account's currency, so this never mixes currencies.
  const rows = await db.getAll<AccountRow>(
    `SELECT id, name, account_type AS accountType, currency_code AS currencyCode,
            opening_balance_minor AS openingBalanceMinor, is_archived AS isArchived,
            created_at AS createdAt, updated_at AS updatedAt,
            CAST(opening_balance_minor + COALESCE((
              SELECT SUM(CASE WHEN type = 'income' THEN amount_minor ELSE -amount_minor END)
              FROM transactions WHERE account_id = accounts.id
            ), 0) AS TEXT) AS balance
     FROM accounts ORDER BY is_archived, name COLLATE NOCASE`,
  );
  return rows.map(({ balance, ...row }) => ({
    ...row,
    isArchived: row.isArchived === 1,
    balanceMinor: exactTotal(balance),
  }));
}

async function getExisting(db: SqlExecutor, id: string): Promise<AccountWithBalance> {
  const account = (await listAll(db)).find((item) => item.id === id);
  if (!account) throw new NotFoundError('account');
  return account;
}

const isUsed = async (db: SqlExecutor, id: string) =>
  (await db.getFirst('SELECT 1 AS used FROM transactions WHERE account_id = ? LIMIT 1', [id])) !== null;

type AccountIssue = FieldIssue<keyof AccountInput>;

async function check(db: SqlExecutor, input: AccountInput, ownId?: string): Promise<AccountIssue[]> {
  const issues: AccountIssue[] = [];
  const nameMessage = nameProblem(input.name, (await listAll(db)).filter((account) => account.id !== ownId));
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
