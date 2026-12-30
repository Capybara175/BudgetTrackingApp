import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createDatabase } from '../src/db/database.ts';
import { initializeDatabase } from '../src/db/initialize.ts';
import { migrate } from '../src/db/migrate.ts';
import { migrations } from '../src/db/migrations.ts';
import { createCategoriesRepository } from '../src/repositories/categories.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

test('a new database offers built-in categories of each type', async () => {
  const categories = createCategoriesRepository(await initializeDatabase(openNodeConnection()));
  for (const type of ['income', 'expense'] as const) {
    const list = await categories.listActive(type);
    assert.ok(list.length > 0);
    assert.ok(list.every((c) => c.type === type && c.isBuiltIn === true && c.isArchived === false));
  }
});

test('archived categories are not offered', async () => {
  const db = await initializeDatabase(openNodeConnection());
  await db.run("UPDATE categories SET is_archived = 1 WHERE type = 'income'");
  assert.deepEqual(await createCategoriesRepository(db).listActive('income'), []);
});

test('upgrading a version 1 database adds categories and keeps its settings', async () => {
  const db = createDatabase(openNodeConnection());
  await migrate(db, migrations.slice(0, 1));
  await db.run("UPDATE settings SET preferred_currency_code = 'PHP'");
  await migrate(db, migrations);
  assert.ok((await createCategoriesRepository(db).listActive('expense')).length > 0);
  assert.deepEqual(await db.getAll('SELECT preferred_currency_code AS c FROM settings'), [{ c: 'PHP' }]);
});
