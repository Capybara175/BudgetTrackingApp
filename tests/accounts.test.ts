import assert from 'node:assert/strict';
import { test } from 'node:test';

import { initializeDatabase } from '../src/db/initialize.ts';
import { ValidationError } from '../src/domain/errors.ts';
import { combineBalances } from '../src/domain/balances.ts';
import { createAccountsRepository, type AccountInput } from '../src/repositories/accounts.ts';
import { createTransactionsRepository } from '../src/repositories/transactions.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

const T0 = '2026-01-15T08:00:00.000Z';
const T1 = '2026-01-16T09:00:00.000Z';
const CARD: AccountInput = { name: 'Card', accountType: 'credit_card', currencyCode: 'PHP', openingBalanceMinor: -5000 };

async function setup() {
  const db = await initializeDatabase(openNodeConnection());
  let time = T0;
  const accounts = createAccountsRepository(db, () => new Date(time));
  const transactions = createTransactionsRepository(db);
  const add = (type: 'income' | 'expense', amountMinor: number, accountId: string | null) =>
    transactions.create({
      amountMinor, type, currencyCode: 'PHP', transactionDate: '2026-01-15', accountId,
      categoryId: type === 'income' ? 'builtin-income-salary' : 'builtin-expense-food',
    });
  const get = async (id: string) => (await accounts.list()).find((account) => account.id === id);
  return { accounts, transactions, add, get, setTime: (value: string) => (time = value) };
}

const refusesFields = (promise: Promise<unknown>, ...fields: string[]) =>
  assert.rejects(promise, (error) => {
    assert.ok(error instanceof ValidationError, String(error));
    assert.deepEqual(error.issues.map((issue) => issue.field).sort(), fields.sort());
    return true;
  });

test('a created account is listed with its opening balance as its balance', async () => {
  const { accounts } = await setup();
  const created = await accounts.create({ ...CARD, name: ' Card ' });
  assert.deepEqual(created, {
    ...CARD, id: created.id, isArchived: false, createdAt: T0, updatedAt: T0,
    balanceMinor: -5000, setAsideMinor: 0, availableMinor: -5000,
  });
  assert.deepEqual(await accounts.list(), [created]);
});

test('the balance adds income and subtracts expenses of that account only', async () => {
  const { accounts, add, get } = await setup();
  const card = await accounts.create(CARD);
  const cash = await accounts.create({ ...CARD, name: 'Cash', accountType: 'cash', openingBalanceMinor: 100 });
  await add('income', 10_000, card.id);
  await add('expense', 1_050, card.id);
  await add('expense', 999, null);
  assert.equal((await get(card.id))?.balanceMinor, 3_950);
  assert.equal((await get(cash.id))?.balanceMinor, 100);
});

test('the combined balance adds open accounts of each currency and never mixes currencies', async () => {
  const { accounts, add } = await setup();
  const card = await accounts.create(CARD);
  await accounts.create({ ...CARD, name: 'Cash', openingBalanceMinor: 8_000 });
  await accounts.create({ ...CARD, name: 'Dollars', currencyCode: 'USD', openingBalanceMinor: 300 });
  const old = await accounts.create({ ...CARD, name: 'Old', openingBalanceMinor: 999 });
  await accounts.setArchived(old.id, true);
  await add('income', 1_000, card.id);
  assert.deepEqual(combineBalances(await accounts.list()), [
    { currencyCode: 'PHP', totals: { balanceMinor: 4_000, setAsideMinor: 0, availableMinor: 4_000 } },
    { currencyCode: 'USD', totals: { balanceMinor: 300, setAsideMinor: 0, availableMinor: 300 } },
  ]);
});

test('the combined balance includes what is set aside', () => {
  const account = { currencyCode: 'PHP', isArchived: false };
  assert.deepEqual(
    combineBalances([
      { ...account, balanceMinor: 100, setAsideMinor: 30, availableMinor: 70 },
      { ...account, balanceMinor: 10, setAsideMinor: 20, availableMinor: -10 },
    ]),
    [{ currencyCode: 'PHP', totals: { balanceMinor: 110, setAsideMinor: 50, availableMinor: 60 } }],
  );
});

test('a combined balance too large to be exact is left out instead of rounded', () => {
  const huge = {
    currencyCode: 'PHP', isArchived: false, balanceMinor: Number.MAX_SAFE_INTEGER, setAsideMinor: 0,
    availableMinor: Number.MAX_SAFE_INTEGER,
  };
  assert.deepEqual(combineBalances([huge, { ...huge, balanceMinor: 1, availableMinor: 1 }]), [
    { currencyCode: 'PHP', totals: null },
  ]);
  // The sum fits even though a step on the way to it does not.
  const back = { ...huge, balanceMinor: -5, availableMinor: -5 };
  assert.equal(combineBalances([huge, { ...huge, balanceMinor: 1, availableMinor: 1 }, back])[0]?.totals?.balanceMinor,
    Number.MAX_SAFE_INTEGER - 4);
});

test('accounts are listed by name with archived ones last', async () => {
  const { accounts } = await setup();
  for (const name of ['b', 'A', 'c']) await accounts.create({ ...CARD, name });
  const a = (await accounts.list())[0];
  assert.ok(a);
  await accounts.setArchived(a.id, true);
  assert.deepEqual((await accounts.list()).map((account) => account.name), ['b', 'c', 'A']);
});

const refused: [string, Partial<Record<keyof AccountInput, unknown>>, string[]][] = [
  ['a blank name', { name: ' ' }, ['name']],
  ['an unknown type', { accountType: 'crypto' }, ['accountType']],
  ['an unsupported currency', { currencyCode: 'ZZZ' }, ['currencyCode']],
  ['a fractional opening balance', { openingBalanceMinor: 1.5 }, ['openingBalanceMinor']],
  ['several problems at once', { name: '', currencyCode: '' }, ['name', 'currencyCode']],
];
for (const [name, overrides, fields] of refused) {
  test(`create refuses ${name}`, async () => {
    const { accounts } = await setup();
    await refusesFields(accounts.create({ ...CARD, ...overrides } as AccountInput), ...fields);
    assert.deepEqual(await accounts.list(), []);
  });
}

test('account names are unique ignoring case', async () => {
  const { accounts } = await setup();
  await accounts.create(CARD);
  await refusesFields(accounts.create({ ...CARD, name: 'CARD' }), 'name');
});

test('an unused account can be edited completely', async () => {
  const { accounts, setTime } = await setup();
  const { id } = await accounts.create(CARD);
  setTime(T1);
  const changed: AccountInput = { name: 'Bank', accountType: 'bank', currencyCode: 'USD', openingBalanceMinor: 7 };
  assert.deepEqual(await accounts.update(id, changed), {
    ...changed, id, isArchived: false, createdAt: T0, updatedAt: T1, balanceMinor: 7, setAsideMinor: 0, availableMinor: 7,
  });
});

test('an account with transactions can be edited but keeps its currency', async () => {
  const { accounts, add, get } = await setup();
  const { id } = await accounts.create(CARD);
  await add('income', 100, id);
  const updated = await accounts.update(id, { ...CARD, name: 'Visa', openingBalanceMinor: 0 });
  assert.equal(updated.name, 'Visa');
  assert.equal(updated.balanceMinor, 100);
  await refusesFields(accounts.update(id, { ...CARD, currencyCode: 'USD' }), 'currencyCode');
  assert.deepEqual(await get(id), updated);
});

test('an account can be archived and restored', async () => {
  const { accounts, get } = await setup();
  const { id } = await accounts.create(CARD);
  await accounts.setArchived(id, true);
  assert.equal((await get(id))?.isArchived, true);
  await accounts.setArchived(id, false);
  assert.equal((await get(id))?.isArchived, false);
});

test('only an unused account can be deleted', async () => {
  const { accounts, add } = await setup();
  const unused = await accounts.create({ ...CARD, name: 'Unused' });
  const used = await accounts.create(CARD);
  await add('expense', 1, used.id);
  await accounts.delete(unused.id);
  await assert.rejects(accounts.delete(used.id), /archive it instead/i);
  assert.deepEqual((await accounts.list()).map((account) => account.id), [used.id]);
});

test('changing a missing account is an error', async () => {
  const { accounts } = await setup();
  await assert.rejects(accounts.update('nope', CARD), /no longer exists/);
  await assert.rejects(accounts.setArchived('nope', true), /no longer exists/);
  await assert.rejects(accounts.delete('nope'), /no longer exists/);
});
