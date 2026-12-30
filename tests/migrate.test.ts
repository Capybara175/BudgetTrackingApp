import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createDatabase } from '../src/db/database.ts';
import { initializeDatabase } from '../src/db/initialize.ts';
import { migrate } from '../src/db/migrate.ts';
import { migrations } from '../src/db/migrations.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

const version = async (db: ReturnType<typeof createDatabase>) =>
  (await db.getFirst<{ user_version: number }>('PRAGMA user_version'))?.user_version;

test('a new database is migrated to the latest version with foreign keys on', async () => {
  const db = await initializeDatabase(openNodeConnection());
  assert.equal(await version(db), migrations.at(-1)?.version);
  assert.equal((await db.getFirst<{ foreign_keys: number }>('PRAGMA foreign_keys'))?.foreign_keys, 1);
  const tables = await db.getAll<{ name: string }>(
    "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name",
  );
  assert.deepEqual(tables.map((t) => t.name), [
    'accounts', 'budget_categories', 'budgets', 'categories', 'recurring_transactions', 'savings_entries', 'savings_goals', 'settings',
    'transactions',
  ]);
});

test('only pending migrations run', async () => {
  const db = createDatabase(openNodeConnection());
  const first = { version: 1, sql: 'CREATE TABLE a (v INTEGER)' };
  await migrate(db, [first]);
  await migrate(db, [first, { version: 2, sql: 'CREATE TABLE b (v INTEGER)' }]);
  assert.equal(await version(db), 2);
});

test('a migration that fails part-way leaves schema and version untouched', async () => {
  const db = createDatabase(openNodeConnection());
  await assert.rejects(migrate(db, [{ version: 1, sql: 'CREATE TABLE a (v INTEGER); INSERT INTO missing VALUES (1);' }]));
  assert.equal(await version(db), 0);
  assert.deepEqual(await db.getAll('SELECT name FROM sqlite_schema'), []);
});

test('a database written by a newer app version is refused', async () => {
  const db = createDatabase(openNodeConnection());
  await db.exec('PRAGMA user_version = 99');
  await assert.rejects(migrate(db, migrations), /newer version/);
  assert.equal(await version(db), 99);
});

test('misnumbered migrations are refused', async () => {
  const db = createDatabase(openNodeConnection());
  await assert.rejects(migrate(db, [{ version: 2, sql: 'SELECT 1' }]), /numbered/);
});

test('data survives closing and reopening the database file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'budget-test-'));
  try {
    const path = join(dir, 'test.db');
    const first = openNodeConnection(path);
    await (await initializeDatabase(first)).run(
      "INSERT INTO categories (id, name, type, created_at, updated_at) VALUES ('c1', 'Food', 'expense', 'now', 'now')",
    );
    first.close();
    const second = openNodeConnection(path);
    const db = await initializeDatabase(second);
    const row = await db.getFirst("SELECT id, name FROM categories WHERE id = 'c1'");
    second.close();
    assert.deepEqual(row, { id: 'c1', name: 'Food' });
  } finally {
    rmSync(dir, { recursive: true });
  }
});
