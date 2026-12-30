import assert from 'node:assert/strict';
import { test } from 'node:test';

import { initializeDatabase } from '../src/db/initialize.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

const NOW = '2026-01-15T00:00:00.000Z';

async function setup() {
  const db = await initializeDatabase(openNodeConnection());
  for (const [id, type] of [['food', 'expense'], ['salary', 'income']] as const) {
    await db.run('INSERT INTO categories (id, name, type, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', [id, id, type, NOW, NOW]);
  }
  await db.run(
    "INSERT INTO accounts (id, name, account_type, currency_code, opening_balance_minor, created_at, updated_at) VALUES ('cash', 'Cash', 'cash', 'PHP', 0, ?, ?)",
    [NOW, NOW],
  );
  const insert = (overrides: Record<string, string | number | null> = {}) => {
    const row = {
      id: 't1', amount_minor: 1050, type: 'expense', currency_code: 'PHP', transaction_date: '2026-01-15',
      category_id: 'food', account_id: 'cash', note: null, created_at: NOW, updated_at: NOW, ...overrides,
    };
    const columns = Object.keys(row);
    return db.run(
      `INSERT INTO transactions (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
      Object.values(row),
    );
  };
  return { db, insert };
}

test('valid transactions are accepted with and without an account', async () => {
  const { db, insert } = await setup();
  await insert();
  await insert({ id: 't2', account_id: null, currency_code: 'JPY' });
  assert.equal((await db.getAll('SELECT id FROM transactions')).length, 2);
});

const rejected: [string, Record<string, string | number | null>, RegExp][] = [
  ['a fractional amount', { amount_minor: 10.5 }, /cannot store REAL/],
  ['a zero amount', { amount_minor: 0 }, /CHECK/],
  ['a negative amount', { amount_minor: -1 }, /CHECK/],
  ['an unknown type', { type: 'transfer' }, /CHECK/],
  ['a malformed currency code', { currency_code: 'php', account_id: null }, /CHECK/],
  ['an impossible date', { transaction_date: '2026-02-30' }, /CHECK/],
  ['a date with a time', { transaction_date: '2026-01-15T10:00:00Z' }, /CHECK/],
  ['a category of the other type', { category_id: 'salary' }, /FOREIGN KEY/],
  ['a missing category', { category_id: 'nope' }, /FOREIGN KEY/],
  ['a missing account', { account_id: 'nope' }, /FOREIGN KEY/],
  ['a currency that differs from the account', { currency_code: 'USD' }, /FOREIGN KEY/],
];
for (const [name, overrides, error] of rejected) {
  test(`the schema rejects ${name}`, async () => {
    const { insert } = await setup();
    await assert.rejects(insert(overrides), error);
  });
}

for (const table of ['categories', 'accounts']) {
  test(`${table} in use cannot be deleted`, async () => {
    const { db, insert } = await setup();
    await insert();
    await assert.rejects(db.run(`DELETE FROM ${table}`), /FOREIGN KEY/);
  });
}
