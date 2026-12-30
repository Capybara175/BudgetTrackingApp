import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createDatabase } from '../src/db/database.ts';
import { initializeDatabase } from '../src/db/initialize.ts';
import { migrate } from '../src/db/migrate.ts';
import { migrations } from '../src/db/migrations.ts';
import { ValidationError } from '../src/domain/errors.ts';
import { createCategoriesRepository } from '../src/repositories/categories.ts';
import { createTransactionsRepository } from '../src/repositories/transactions.ts';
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

const T0 = '2026-01-15T08:00:00.000Z';
const T1 = '2026-01-16T09:00:00.000Z';

async function setup() {
  const db = await initializeDatabase(openNodeConnection());
  let time = T0;
  const categories = createCategoriesRepository(db, () => new Date(time));
  const spend = (categoryId: string) =>
    createTransactionsRepository(db).create({
      amountMinor: 100, type: 'expense', currencyCode: 'PHP', transactionDate: '2026-01-15', categoryId,
    });
  const get = async (id: string) => (await categories.list()).find((category) => category.id === id);
  return { categories, spend, get, setTime: (value: string) => (time = value) };
}

const refusesName = (promise: Promise<unknown>, message: RegExp) =>
  assert.rejects(promise, (error) => {
    assert.ok(error instanceof ValidationError, String(error));
    assert.equal(error.issues[0]?.field, 'name');
    assert.match(error.message, message);
    return true;
  });

test('a created category has a trimmed name and is offered for its own type only', async () => {
  const { categories } = await setup();
  const pets = await categories.create({ name: '  Pets ', type: 'expense' });
  assert.deepEqual(pets, {
    id: pets.id, name: 'Pets', type: 'expense', isBuiltIn: false, isArchived: false, createdAt: T0, updatedAt: T0,
  });
  assert.ok((await categories.listActive('expense')).some((c) => c.id === pets.id));
  assert.ok(!(await categories.listActive('income')).some((c) => c.id === pets.id));
});

test('category names must be present and unique within a type, ignoring case', async () => {
  const { categories } = await setup();
  await refusesName(categories.create({ name: '  ', type: 'expense' }), /Enter a name/);
  await refusesName(categories.create({ name: 'fOOD', type: 'expense' }), /already/);
  await categories.create({ name: 'Café', type: 'expense' });
  await refusesName(categories.create({ name: 'CAFÉ', type: 'expense' }), /already/);
  assert.equal((await categories.create({ name: 'Food', type: 'income' })).name, 'Food');
});

test('an unknown category type is refused', async () => {
  const { categories } = await setup();
  await assert.rejects(categories.create({ name: 'X', type: 'transfer' as 'income' }), ValidationError);
});

test('a name used by an archived category is refused with a hint to restore it', async () => {
  const { categories } = await setup();
  const { id } = await categories.create({ name: 'Pets', type: 'expense' });
  await categories.setArchived(id, true);
  await refusesName(categories.create({ name: 'pets', type: 'expense' }), /archived/);
});

test('renaming keeps everything else and allows changing only the case', async () => {
  const { categories, setTime } = await setup();
  const created = await categories.create({ name: 'pets', type: 'expense' });
  setTime(T1);
  assert.deepEqual(await categories.rename(created.id, 'Pets'), { ...created, name: 'Pets', updatedAt: T1 });
  await refusesName(categories.rename(created.id, 'Food'), /already/);
});

test('a category can be archived and restored', async () => {
  const { categories, get } = await setup();
  const { id } = await categories.create({ name: 'Pets', type: 'expense' });
  await categories.setArchived(id, true);
  assert.equal((await get(id))?.isArchived, true);
  assert.ok(!(await categories.listActive('expense')).some((c) => c.id === id));
  await categories.setArchived(id, false);
  assert.equal((await get(id))?.isArchived, false);
});

test('only an unused custom category can be deleted', async () => {
  const { categories, spend, get } = await setup();
  const unused = await categories.create({ name: 'Unused', type: 'expense' });
  const used = await categories.create({ name: 'Used', type: 'expense' });
  await spend(used.id);
  await categories.delete(unused.id);
  assert.equal(await get(unused.id), undefined);
  await assert.rejects(categories.delete(used.id), /archive it instead/i);
  await assert.rejects(categories.delete('builtin-expense-food'), /built-in/i);
  assert.ok(await get(used.id));
  assert.ok(await get('builtin-expense-food'));
});

test('changing a missing category is an error', async () => {
  const { categories } = await setup();
  await assert.rejects(categories.rename('nope', 'X'), /no longer exists/);
  await assert.rejects(categories.setArchived('nope', true), /no longer exists/);
  await assert.rejects(categories.delete('nope'), /no longer exists/);
});
