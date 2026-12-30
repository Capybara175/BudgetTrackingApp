import type { Database, SqlExecutor } from '../db/database.ts';
import { InUseError, NotFoundError, ValidationError } from '../domain/errors.ts';
import type { Category, TransactionType } from '../domain/types.ts';
import { nameProblem, newId } from './helpers.ts';

export interface CategoriesRepository {
  /** Every category, by name, with archived ones last. */
  list(): Promise<Category[]>;
  /** Categories that can be chosen for a new transaction of this type, by name. */
  listActive(type: TransactionType): Promise<Category[]>;
  /** The type is permanent, because past transactions depend on it. */
  create(input: Pick<Category, 'name' | 'type'>): Promise<Category>;
  rename(id: string, name: string): Promise<Category>;
  /**
   * Archived categories stay on past transactions but cannot be chosen for new ones.
   * Refused while a recurring transaction uses it, since that would keep adding new ones.
   */
  setArchived(id: string, isArchived: boolean): Promise<void>;
  /** Permanent. Refused for built-in categories and for any that a transaction or budget uses. */
  delete(id: string): Promise<void>;
}

type CategoryRow = Omit<Category, 'isBuiltIn' | 'isArchived'> & { isBuiltIn: number; isArchived: number };

export function createCategoriesRepository(
  db: Database,
  now: () => Date = () => new Date(),
): CategoriesRepository {
  return {
    list: () => listCategories(db),

    listActive: async (type) => (await listCategories(db)).filter((category) => category.type === type && !category.isArchived),

    create: ({ name, type }) =>
      db.transaction(async (tx) => {
        if (type !== 'income' && type !== 'expense') {
          throw new ValidationError([{ field: 'type', message: 'Choose income or expense' }]);
        }
        await assertName(tx, name, type);
        return getExisting(tx, await insertCategory(tx, { name, type }, now().toISOString()));
      }),

    rename: (id, name) =>
      db.transaction(async (tx) => {
        const { type } = await getExisting(tx, id);
        await assertName(tx, name, type, id);
        await tx.run('UPDATE categories SET name = ?, updated_at = ? WHERE id = ?', [
          name.trim(),
          now().toISOString(),
          id,
        ]);
        return getExisting(tx, id);
      }),

    setArchived: (id, isArchived) =>
      db.transaction(async (tx) => {
        if (isArchived) await assertNotRecurring(tx, id);
        const { changes } = await tx.run('UPDATE categories SET is_archived = ?, updated_at = ? WHERE id = ?', [
          isArchived ? 1 : 0,
          now().toISOString(),
          id,
        ]);
        if (changes === 0) throw new NotFoundError('category');
      }),

    delete: (id) =>
      db.transaction(async (tx) => {
        const { isBuiltIn } = await getExisting(tx, id);
        if (isBuiltIn) throw new InUseError('Built-in categories cannot be deleted. Archive it instead');
        await assertNotRecurring(tx, id);
        if (await tx.getFirst('SELECT 1 AS used FROM transactions WHERE category_id = ? LIMIT 1', [id])) {
          throw new InUseError('Transactions use this category. Archive it instead');
        }
        if (await tx.getFirst('SELECT 1 AS used FROM budget_categories WHERE category_id = ? LIMIT 1', [id])) {
          throw new InUseError('A budget uses this category. Archive it instead');
        }
        await tx.run('DELETE FROM categories WHERE id = ?', [id]);
      }),
  };
}

/** Inserts input that has already been checked, and returns the new id. */
export async function insertCategory(
  tx: SqlExecutor,
  { name, type }: Pick<Category, 'name' | 'type'>,
  timestamp: string,
): Promise<string> {
  const id = await newId(tx);
  await tx.run('INSERT INTO categories (id, name, type, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', [
    id,
    name.trim(),
    type,
    timestamp,
    timestamp,
  ]);
  return id;
}

export async function listCategories(db: SqlExecutor): Promise<Category[]> {
  const rows = await db.getAll<CategoryRow>(
    `SELECT id, name, type, is_built_in AS isBuiltIn, is_archived AS isArchived,
            created_at AS createdAt, updated_at AS updatedAt
     FROM categories ORDER BY is_archived, name COLLATE NOCASE`,
  );
  return rows.map((row) => ({ ...row, isBuiltIn: row.isBuiltIn === 1, isArchived: row.isArchived === 1 }));
}

async function getExisting(db: SqlExecutor, id: string): Promise<Category> {
  const category = (await listCategories(db)).find((item) => item.id === id);
  if (!category) throw new NotFoundError('category');
  return category;
}

async function assertName(db: SqlExecutor, name: string, type: TransactionType, ownId?: string): Promise<void> {
  const others = (await listCategories(db)).filter((category) => category.type === type && category.id !== ownId);
  const message = nameProblem(name, others);
  if (message) throw new ValidationError([{ field: 'name', message }]);
}

const isRecurring = async (db: SqlExecutor, id: string) =>
  (await db.getFirst('SELECT 1 AS used FROM recurring_transactions WHERE category_id = ? LIMIT 1', [id])) !== null;

async function assertNotRecurring(db: SqlExecutor, id: string): Promise<void> {
  if (await isRecurring(db, id)) throw new InUseError('A recurring transaction uses this category. Stop that first');
}
