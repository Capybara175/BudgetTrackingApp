import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createDatabase } from '../src/db/database.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

async function setup() {
  const db = createDatabase(openNodeConnection());
  await db.exec('CREATE TABLE t (v INTEGER)');
  const values = async () => (await db.getAll<{ v: number }>('SELECT v FROM t ORDER BY v')).map((r) => r.v);
  return { db, values };
}

test('a transaction commits and returns the callback result', async () => {
  const { db, values } = await setup();
  const result = await db.transaction(async (tx) => {
    await tx.run('INSERT INTO t VALUES (?)', [1]);
    return 'done';
  });
  assert.equal(result, 'done');
  assert.deepEqual(await values(), [1]);
});

test('a failed transaction undoes every write and rethrows', async () => {
  const { db, values } = await setup();
  await assert.rejects(
    db.transaction(async (tx) => {
      await tx.run('INSERT INTO t VALUES (?)', [1]);
      throw new Error('boom');
    }),
    /boom/,
  );
  assert.deepEqual(await values(), []);
});

test('a write made while a transaction is open is not rolled back with it', async () => {
  const { db, values } = await setup();
  const failing = db.transaction(async (tx) => {
    await tx.run('INSERT INTO t VALUES (?)', [1]);
    await new Promise((resolve) => setTimeout(resolve, 10));
    throw new Error('boom');
  });
  const outside = db.run('INSERT INTO t VALUES (?)', [2]);
  await assert.rejects(failing, /boom/);
  await outside;
  assert.deepEqual(await values(), [2]);
});

test('concurrent transactions run one after another', async () => {
  const { db, values } = await setup();
  await Promise.all([1, 2, 3].map((v) => db.transaction((tx) => tx.run('INSERT INTO t VALUES (?)', [v]))));
  assert.deepEqual(await values(), [1, 2, 3]);
});
