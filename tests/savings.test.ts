import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createDatabase } from '../src/db/database.ts';
import { initializeDatabase } from '../src/db/initialize.ts';
import { migrate } from '../src/db/migrate.ts';
import { migrations } from '../src/db/migrations.ts';
import { ValidationError } from '../src/domain/errors.ts';
import { percentOf } from '../src/domain/money.ts';
import { boxTarget, goalStatusLabel } from '../src/domain/savings.ts';
import { createAccountsRepository } from '../src/repositories/accounts.ts';
import { createReportsRepository } from '../src/repositories/reports.ts';
import { createSavingsRepository, type EntryInput, type GoalInput } from '../src/repositories/savings.ts';
import { createTransactionsRepository } from '../src/repositories/transactions.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

const TODAY = '2026-01-15';
const BANK = { name: 'Bank', accountType: 'bank', currencyCode: 'PHP', openingBalanceMinor: 2_000_000 } as const;
const TRIP: GoalInput = {
  name: 'Trip', currencyCode: 'PHP', accountId: null, targetDate: null, plan: { targetMinor: 1_000_000 },
};
const CHALLENGE: GoalInput = { ...TRIP, name: '24 Sweldo', plan: { boxStepMinor: 10_000, boxCount: 24 } };

async function setup() {
  const db = await initializeDatabase(openNodeConnection());
  const savings = createSavingsRepository(db, () => new Date(2026, 0, 15, 12));
  const accounts = createAccountsRepository(db);
  const get = async (id: string) => {
    const goal = (await savings.list()).find((item) => item.id === id);
    assert.ok(goal);
    return goal;
  };
  const entry = (type: EntryInput['type'], amountMinor: number): EntryInput => ({
    type, amountMinor, entryDate: TODAY, note: null,
  });
  return {
    db, savings, accounts, get,
    transactions: createTransactionsRepository(db),
    reports: createReportsRepository(db),
    put: (id: string, amount: number) => savings.addEntry(id, entry('contribution', amount)),
    take: (id: string, amount: number) => savings.addEntry(id, entry('withdrawal', amount)),
    account: async (id: string) => {
      const found = (await accounts.list()).find((item) => item.id === id);
      assert.ok(found);
      return found;
    },
  };
}

const refusesFields = (promise: Promise<unknown>, ...fields: string[]) =>
  assert.rejects(promise, (error) => {
    assert.ok(error instanceof ValidationError, String(error));
    assert.deepEqual(error.issues.map((issue) => issue.field).sort(), fields.sort());
    return true;
  });

test('24 boxes from 100 make 30,000 and from 50 make 15,000', () => {
  assert.equal(boxTarget(10_000, 24), 3_000_000);
  assert.equal(boxTarget(5_000, 24), 1_500_000);
});

test('the percentage is rounded down, so 100 means that the target is reached', () => {
  assert.equal(percentOf(29, 100), 29); // 28.999... with floating-point arithmetic
  assert.equal(percentOf(999_999, 1_000_000), 99);
  assert.equal(percentOf(1_500, 1_000), 150);
  assert.equal(percentOf(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER), 100);
});

test('a goal at its target is shown as reached until it is completed', () => {
  const label = (status: 'active' | 'paused' | 'completed', savedMinor: number) =>
    goalStatusLabel({ status, savedMinor, targetMinor: 100 });
  assert.equal(label('active', 99), 'Active');
  assert.equal(label('active', 100), 'Active · Reached');
  assert.equal(label('paused', 150), 'Paused · Reached');
  assert.equal(label('completed', 100), 'Completed');
});

test('a simple goal starts active and empty', async () => {
  const { savings } = await setup();
  const created = await savings.create({ ...TRIP, name: ' Trip ', targetDate: '2026-12-31' });
  assert.deepEqual(await savings.list(), [created]);
  const { id: _id, createdAt: _c, updatedAt: _u, ...details } = created;
  assert.deepEqual(details, {
    name: 'Trip', currencyCode: 'PHP', accountId: null, targetMinor: 1_000_000, targetDate: '2026-12-31',
    boxStepMinor: null, boxCount: null, status: 'active', savedMinor: 0, filledBoxes: [], entryCount: 0,
  });
});

test('a box challenge works out its own target', async () => {
  const { savings } = await setup();
  const goal = await savings.create(CHALLENGE);
  assert.deepEqual([goal.targetMinor, goal.boxStepMinor, goal.boxCount], [3_000_000, 10_000, 24]);
});

const refused: [string, Partial<Record<keyof GoalInput, unknown>>, string[]][] = [
  ['a blank name', { name: ' ' }, ['name']],
  ['a zero target', { plan: { targetMinor: 0 } }, ['targetMinor']],
  ['a fractional target', { plan: { targetMinor: 1.5 } }, ['targetMinor']],
  ['a zero box amount', { plan: { boxStepMinor: 0, boxCount: 24 } }, ['boxStepMinor']],
  ['no boxes', { plan: { boxStepMinor: 100, boxCount: 0 } }, ['boxCount']],
  ['too many boxes', { plan: { boxStepMinor: 100, boxCount: 367 } }, ['boxCount']],
  ['boxes that add up to too much', { plan: { boxStepMinor: Number.MAX_SAFE_INTEGER, boxCount: 2 } }, ['boxStepMinor']],
  ['an unsupported currency', { currencyCode: 'ZZZ' }, ['currencyCode']],
  ['an impossible target date', { targetDate: '2026-02-30' }, ['targetDate']],
  ['a missing account', { accountId: 'nope' }, ['accountId']],
];
for (const [name, overrides, fields] of refused) {
  test(`create refuses ${name}`, async () => {
    const { savings } = await setup();
    await refusesFields(savings.create({ ...TRIP, ...overrides } as GoalInput), ...fields);
    assert.deepEqual(await savings.list(), []);
  });
}

test('goal names are unique, ignoring case', async () => {
  const { savings } = await setup();
  const { id } = await savings.create(TRIP);
  await refusesFields(savings.create({ ...TRIP, name: 'TRIP' }), 'name');
  await savings.update(id, { ...TRIP, name: 'trip' });
});

test('an account must be open and use the same currency', async () => {
  const { savings, accounts } = await setup();
  const bank = await accounts.create(BANK);
  await refusesFields(savings.create({ ...TRIP, accountId: bank.id, currencyCode: 'USD' }), 'accountId');
  await accounts.setArchived(bank.id, true);
  await refusesFields(savings.create({ ...TRIP, accountId: bank.id }), 'accountId');
});

test('the saved amount is contributions minus withdrawals of that goal', async () => {
  const { savings, put, take, get } = await setup();
  const trip = await savings.create(TRIP);
  const other = await savings.create({ ...TRIP, name: 'Other' });
  await put(trip.id, 50_000);
  await put(trip.id, 20_000);
  await take(trip.id, 30_000);
  await put(other.id, 1);
  assert.equal((await get(trip.id)).savedMinor, 40_000);
  assert.equal((await get(trip.id)).entryCount, 3);
  assert.equal((await get(other.id)).savedMinor, 1);
});

test('no more can be withdrawn than was saved', async () => {
  const { savings, put, take, get } = await setup();
  const { id } = await savings.create(TRIP);
  await put(id, 500);
  await refusesFields(take(id, 501), 'amountMinor');
  await take(id, 500);
  assert.equal((await get(id)).savedMinor, 0);
});

const refusedEntries: [string, Partial<Record<keyof EntryInput, unknown>>, string[]][] = [
  ['a zero amount', { amountMinor: 0 }, ['amountMinor']],
  ['an unknown type', { type: 'gift' }, ['type']],
  ['an impossible date', { entryDate: '2026-02-30' }, ['entryDate']],
  ['a future date', { entryDate: '2026-01-16' }, ['entryDate']],
];
for (const [name, overrides, fields] of refusedEntries) {
  test(`an entry with ${name} is refused`, async () => {
    const { savings, get } = await setup();
    const { id } = await savings.create(TRIP);
    const entry = { type: 'contribution', amountMinor: 100, entryDate: TODAY, note: null, ...overrides } as EntryInput;
    await refusesFields(savings.addEntry(id, entry), ...fields);
    assert.equal((await get(id)).entryCount, 0);
  });
}

test('a contribution that would make a total too large to show is refused', async () => {
  const { savings, accounts, put, get } = await setup();
  const bank = await accounts.create({ ...BANK, openingBalanceMinor: 0 });
  const first = await savings.create({ ...TRIP, accountId: bank.id });
  const second = await savings.create({ ...TRIP, name: 'Second', accountId: bank.id });
  await put(first.id, Number.MAX_SAFE_INTEGER);
  await assert.rejects(put(first.id, 1), /too large/);
  await assert.rejects(put(second.id, 1), /too large/);
  assert.equal((await get(second.id)).savedMinor, 0);
});

test('reopening a goal or moving it to an account cannot make a total too large to show', async () => {
  const { savings, accounts, put, get } = await setup();
  const bank = await accounts.create({ ...BANK, openingBalanceMinor: 0 });
  const full = await savings.create({ ...TRIP, accountId: bank.id });
  await put(full.id, Number.MAX_SAFE_INTEGER);
  const other = await savings.create({ ...TRIP, name: 'Other' });
  await put(other.id, 1);
  await assert.rejects(savings.update(other.id, { ...TRIP, name: 'Other', accountId: bank.id }), /too large/);
  assert.equal((await get(other.id)).accountId, null);
  await savings.setStatus(full.id, 'completed');
  await savings.update(other.id, { ...TRIP, name: 'Other', accountId: bank.id });
  await assert.rejects(savings.setStatus(full.id, 'active'), /too large/);
  assert.equal((await get(full.id)).status, 'completed');
});

test('deleting a withdrawal puts its amount back', async () => {
  const { savings, put, take, get } = await setup();
  const { id } = await savings.create(TRIP);
  await put(id, 500);
  await take(id, 400);
  const withdrawal = (await savings.entries(id)).find((entry) => entry.type === 'withdrawal');
  assert.ok(withdrawal);
  await savings.deleteEntry(withdrawal.id);
  assert.equal((await get(id)).savedMinor, 500);
});

test('filling a box records its amount', async () => {
  const { savings, get } = await setup();
  const { id } = await savings.create(CHALLENGE);
  await savings.fillBox(id, 24, TODAY);
  await savings.fillBox(id, 2, TODAY);
  const goal = await get(id);
  assert.equal(goal.savedMinor, 260_000);
  assert.deepEqual(goal.filledBoxes, [2, 24]);
  const [latest] = await savings.entries(id);
  assert.equal(latest?.boxNumber, 2);
  assert.equal(latest?.amountMinor, 20_000);
});

test('filling every box reaches the target exactly', async () => {
  const { savings, get } = await setup();
  const { id } = await savings.create(CHALLENGE);
  for (let box = 1; box <= 24; box += 1) await savings.fillBox(id, box, TODAY);
  const goal = await get(id);
  assert.equal(goal.savedMinor, goal.targetMinor);
  assert.equal(goal.status, 'active');
});

test('a box tapped twice at once is recorded once', async () => {
  const { savings, get } = await setup();
  const { id } = await savings.create(CHALLENGE);
  const results = await Promise.allSettled([savings.fillBox(id, 7, TODAY), savings.fillBox(id, 7, TODAY)]);
  assert.deepEqual(results.map((result) => result.status), ['fulfilled', 'rejected']);
  assert.equal((await get(id)).savedMinor, 70_000);
});

test('boxes outside the challenge, on a simple goal or in the future are refused', async () => {
  const { savings } = await setup();
  const challenge = await savings.create(CHALLENGE);
  const trip = await savings.create(TRIP);
  for (const box of [0, 25, 1.5]) await refusesFields(savings.fillBox(challenge.id, box, TODAY), 'boxNumber');
  await refusesFields(savings.fillBox(trip.id, 1, TODAY), 'boxNumber');
  await refusesFields(savings.fillBox(challenge.id, 1, '2026-01-16'), 'entryDate');
});

test('a withdrawal keeps boxes filled, and any amount can be put back', async () => {
  const { savings, put, take, get } = await setup();
  const { id } = await savings.create(CHALLENGE);
  await savings.fillBox(id, 5, TODAY);
  await take(id, 12_345);
  assert.deepEqual([(await get(id)).savedMinor, (await get(id)).filledBoxes], [37_655, [5]]);
  await put(id, 12_345);
  assert.equal((await get(id)).savedMinor, 50_000);
});

test('deleting an entry undoes it and opens its box again', async () => {
  const { savings, get } = await setup();
  const { id } = await savings.create(CHALLENGE);
  await savings.fillBox(id, 5, TODAY);
  const [entry] = await savings.entries(id);
  assert.ok(entry);
  await savings.deleteEntry(entry.id);
  assert.deepEqual([(await get(id)).savedMinor, (await get(id)).filledBoxes], [0, []]);
  await savings.fillBox(id, 5, TODAY);
  await assert.rejects(savings.deleteEntry(entry.id), /no longer exists/);
});

test('a contribution that was since withdrawn cannot be deleted', async () => {
  const { savings, put, take, get } = await setup();
  const { id } = await savings.create(TRIP);
  await put(id, 500);
  await take(id, 400);
  const contribution = (await savings.entries(id)).find((entry) => entry.type === 'contribution');
  assert.ok(contribution);
  await assert.rejects(savings.deleteEntry(contribution.id), /below zero/);
  assert.equal((await get(id)).savedMinor, 100);
});

test('entries are listed newest first', async () => {
  const { savings } = await setup();
  const { id } = await savings.create(TRIP);
  const base = { type: 'contribution', amountMinor: 1 } as const;
  await savings.addEntry(id, { ...base, entryDate: '2026-01-10', note: 'b' });
  await savings.addEntry(id, { ...base, entryDate: '2026-01-10', note: ' c ' });
  await savings.addEntry(id, { ...base, entryDate: '2026-01-02', note: ' ' });
  assert.deepEqual((await savings.entries(id)).map((entry) => entry.note), ['c', 'b', null]);
});

test('name, target, date and account can be edited after saving has started', async () => {
  const { savings, accounts, put, get } = await setup();
  const bank = await accounts.create(BANK);
  const { id } = await savings.create(TRIP);
  await put(id, 5_000);
  await savings.update(id, {
    name: 'Japan', currencyCode: 'PHP', accountId: bank.id, targetDate: '2027-01-01', plan: { targetMinor: 4_000 },
  });
  const goal = await get(id);
  assert.deepEqual(
    [goal.name, goal.accountId, goal.targetDate, goal.targetMinor, goal.savedMinor],
    ['Japan', bank.id, '2027-01-01', 4_000, 5_000],
  );
});

test('currency and box layout lock with the first entry', async () => {
  const { savings, put } = await setup();
  const trip = await savings.create({ ...TRIP, currencyCode: 'USD' });
  await savings.update(trip.id, TRIP);
  await put(trip.id, 1);
  await refusesFields(savings.update(trip.id, { ...TRIP, currencyCode: 'USD' }), 'currencyCode');
  await refusesFields(savings.update(trip.id, { ...TRIP, plan: { boxStepMinor: 1, boxCount: 3 } }), 'boxCount');

  const challenge = await savings.create(CHALLENGE);
  await savings.update(challenge.id, { ...CHALLENGE, plan: { boxStepMinor: 5_000, boxCount: 24 } });
  await savings.fillBox(challenge.id, 1, TODAY);
  await refusesFields(savings.update(challenge.id, CHALLENGE), 'boxCount');
  await refusesFields(savings.update(challenge.id, { ...CHALLENGE, plan: { targetMinor: 5 } }), 'boxCount');
  await savings.update(challenge.id, { ...CHALLENGE, name: 'Halved', plan: { boxStepMinor: 5_000, boxCount: 24 } });
});

test('a paused goal takes no contributions but allows withdrawals', async () => {
  const { savings, put, take, get } = await setup();
  const { id } = await savings.create(CHALLENGE);
  await savings.fillBox(id, 1, TODAY);
  await savings.setStatus(id, 'paused');
  await assert.rejects(put(id, 1), /paused/);
  await assert.rejects(savings.fillBox(id, 2, TODAY), /paused/);
  await take(id, 1_000);
  assert.equal((await get(id)).savedMinor, 9_000);
  await savings.setStatus(id, 'active');
  await put(id, 1_000);
});

test('a completed goal keeps its history unchanged until it is reopened', async () => {
  const { savings, put, take, get } = await setup();
  const { id } = await savings.create(TRIP);
  await put(id, 700);
  await savings.setStatus(id, 'completed');
  const [entry] = await savings.entries(id);
  assert.ok(entry);
  for (const attempt of [() => put(id, 1), () => take(id, 1), () => savings.deleteEntry(entry.id)]) {
    await assert.rejects(attempt, /completed/);
  }
  assert.equal((await get(id)).savedMinor, 700);
  await savings.setStatus(id, 'active');
  await take(id, 700);
});

test('savings never change balances or totals, only what is available', async () => {
  const { savings, accounts, transactions, reports, account, put, take } = await setup();
  const bank = await accounts.create(BANK);
  await transactions.create({
    amountMinor: 500_000, type: 'income', currencyCode: 'PHP', transactionDate: TODAY,
    categoryId: 'builtin-income-salary', accountId: bank.id,
  });
  const totals = await reports.totals({});
  const trip = await savings.create({ ...TRIP, accountId: bank.id });
  const paused = await savings.create({ ...TRIP, name: 'Paused', accountId: bank.id });
  const done = await savings.create({ ...TRIP, name: 'Done', accountId: bank.id });
  const elsewhere = await savings.create({ ...TRIP, name: 'Elsewhere' });
  await put(trip.id, 100_000);
  await take(trip.id, 40_000);
  await put(paused.id, 7_000);
  await put(done.id, 900_000);
  await put(elsewhere.id, 5);
  await savings.setStatus(paused.id, 'paused');
  await savings.setStatus(done.id, 'completed');

  const current = await account(bank.id);
  assert.equal(current.balanceMinor, 2_500_000);
  assert.equal(current.setAsideMinor, 67_000);
  assert.equal(current.availableMinor, 2_433_000);
  assert.deepEqual(await reports.totals({}), totals);
  assert.equal((await transactions.list()).length, 1);

  await savings.setStatus(done.id, 'active');
  assert.equal((await account(bank.id)).setAsideMinor, 967_000);
});

test('more can be set aside than the account holds', async () => {
  const { savings, accounts, account, put } = await setup();
  const bank = await accounts.create({ ...BANK, openingBalanceMinor: 100 });
  const { id } = await savings.create({ ...TRIP, accountId: bank.id });
  await put(id, 150);
  assert.equal((await account(bank.id)).availableMinor, -50);
});

test('deleting a goal removes its history and frees the money', async () => {
  const { db, savings, accounts, account, put } = await setup();
  const bank = await accounts.create(BANK);
  const { id } = await savings.create({ ...TRIP, accountId: bank.id });
  await put(id, 1_000);
  await savings.delete(id);
  assert.deepEqual(await savings.list(), []);
  assert.deepEqual(await db.getAll('SELECT id FROM savings_entries'), []);
  const current = await account(bank.id);
  assert.deepEqual([current.balanceMinor, current.setAsideMinor], [2_000_000, 0]);
  await assert.rejects(savings.delete(id), /no longer exists/);
});

test('an account used by a goal is protected', async () => {
  const { savings, accounts } = await setup();
  const bank = await accounts.create(BANK);
  const { id } = await savings.create({ ...TRIP, accountId: bank.id });
  await refusesFields(accounts.update(bank.id, { ...BANK, currencyCode: 'USD' }), 'currencyCode');
  for (const status of ['active', 'paused'] as const) {
    await savings.setStatus(id, status);
    await assert.rejects(accounts.setArchived(bank.id, true), /savings goal/);
    await assert.rejects(accounts.delete(bank.id), /savings goal/);
  }
  await savings.setStatus(id, 'completed');
  await assert.rejects(accounts.delete(bank.id), /savings goal/);
  await accounts.setArchived(bank.id, true);
  // Reopening would set money aside in an archived account.
  await assert.rejects(savings.setStatus(id, 'active'), /archived/);
  await savings.update(id, { ...TRIP, name: 'Old trip', accountId: bank.id });
  await savings.delete(id);
  await accounts.delete(bank.id);
});

test('the schema refuses a box used twice and a target that does not match the boxes', async () => {
  const { db, savings } = await setup();
  const { id } = await savings.create(CHALLENGE);
  await savings.fillBox(id, 1, TODAY);
  await assert.rejects(
    db.run(`INSERT INTO savings_entries SELECT 'copy', goal_id, type, amount_minor, entry_date, box_number, note,
            created_at, updated_at FROM savings_entries`),
    /UNIQUE/,
  );
  await assert.rejects(db.run('UPDATE savings_goals SET target_minor = 5'), /CHECK/);
  await assert.rejects(db.run('UPDATE savings_goals SET box_step_minor = NULL'), /CHECK/);
});

test('upgrading a version 3 database keeps its data', async () => {
  const db = createDatabase(openNodeConnection());
  await db.exec('PRAGMA foreign_keys = ON');
  await migrate(db, migrations.slice(0, 3));
  const kept = await createTransactionsRepository(db).create({
    amountMinor: 1, type: 'expense', currencyCode: 'PHP', transactionDate: '2026-01-01', categoryId: 'builtin-expense-food',
  });
  await migrate(db, migrations);
  assert.deepEqual(await createTransactionsRepository(db).list(), [kept]);
  assert.deepEqual(await createSavingsRepository(db).list(), []);
});
