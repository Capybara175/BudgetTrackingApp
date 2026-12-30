import type { Database } from '../db/database.ts';
import type { Category, TransactionType } from '../domain/types.ts';

export interface CategoriesRepository {
  /** Categories that can be chosen for a new transaction of this type, by name. */
  listActive(type: TransactionType): Promise<Category[]>;
}

type CategoryRow = Omit<Category, 'isBuiltIn' | 'isArchived'> & { isBuiltIn: number; isArchived: number };

export function createCategoriesRepository(db: Database): CategoriesRepository {
  return {
    async listActive(type) {
      const rows = await db.getAll<CategoryRow>(
        `SELECT id, name, type, is_built_in AS isBuiltIn, is_archived AS isArchived,
                created_at AS createdAt, updated_at AS updatedAt
         FROM categories WHERE type = ? AND is_archived = 0 ORDER BY name COLLATE NOCASE`,
        [type],
      );
      return rows.map((row) => ({ ...row, isBuiltIn: row.isBuiltIn === 1, isArchived: row.isArchived === 1 }));
    },
  };
}
