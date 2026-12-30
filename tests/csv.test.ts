import assert from 'node:assert/strict';
import { test } from 'node:test';

import { initializeDatabase } from '../src/db/initialize.ts';
import { decodeCsv, parseCsv, toCsv } from '../src/domain/csv.ts';
import type { TransactionInput } from '../src/domain/transaction-input.ts';
import { createAccountsRepository } from '../src/repositories/accounts.ts';
import { createCategoriesRepository } from '../src/repositories/categories.ts';
import { createCsvRepository } from '../src/repositories/csv.ts';
import { createTransactionsRepository } from '../src/repositories/transactions.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

const HEADER = 'date,type,amount,currency,category,account,note';
const LUNCH: TransactionInput = {
  amountMinor: 1050, type: 'expense', currencyCode: 'PHP', transactionDate: '2026-01-15',
  categoryId: 'builtin-expense-food', accountId: null, note: 'Lunch',
};

async function setup() {
  const db = await initializeDatabase(openNodeConnection());
  const transactions = createTransactionsRepository(db);
  return {
    transactions,
    csv: createCsvRepository(db),
    accounts: createAccountsRepository(db),
    categories: createCategoriesRepository(db),
    count: async () => (await transactions.list()).length,
  };
}

test('CSV text survives commas, quotes, line breaks and accents', () => {
  const rows = [['a,b', 'say "hi"', 'two\nlines', 'é', ''], ['1', '2', '3', '4', '5']];
  assert.deepEqual(parseCsv(toCsv(rows)), rows);
});

test('CSV reading accepts either line ending, a byte order mark and no final line break', () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n1,2\n3,4'), [['a', 'b'], ['1', '2'], ['3', '4']]);
});

test('broken quoting is refused instead of guessed', () => {
  assert.throws(() => parseCsv('a,"b\n1,2'), /quot/i);
  assert.throws(() => parseCsv('"a"b,c'), /quot/i);
});

test('export writes exact amounts, oldest first', async () => {
  const { transactions, csv } = await setup();
  await transactions.create(LUNCH);
  await transactions.create({ ...LUNCH, amountMinor: 500, currencyCode: 'JPY', transactionDate: '2026-01-01', note: null });
  const { text, count } = await csv.exportAll();
  assert.equal(count, 2);
  assert.equal(text, `\uFEFF${HEADER}\r\n2026-01-01,expense,500,JPY,Food,,\r\n2026-01-15,expense,10.50,PHP,Food,,Lunch\r\n`);
});

test('an export imported into an empty app gives the same transactions in the same order', async () => {
  const source = await setup();
  const pets = await source.categories.create({ name: 'Pets, "all"', type: 'expense' });
  const card = await source.accounts.create({ name: 'Card', accountType: 'credit_card', currencyCode: 'PHP', openingBalanceMinor: 0 });
  const notes = ['=1+1', "'quoted", "'=both", '-5', '@x', 'two\nlines', 'plain', null];
  for (const note of notes) await source.transactions.create({ ...LUNCH, categoryId: pets.id, accountId: card.id, note });

  const target = await setup();
  await target.csv.import((await source.csv.exportAll()).text);
  assert.deepEqual((await target.transactions.list()).map((t) => t.note).reverse(), notes);
  assert.ok((await target.categories.list()).some((c) => c.name === 'Pets, "all"' && c.type === 'expense'));
  const [account] = await target.accounts.list();
  assert.equal(account?.name, 'Card');
  assert.equal(account?.balanceMinor, -1050 * notes.length);
  assert.equal((await target.csv.exportAll()).text, (await source.csv.exportAll()).text);
});

test('text that a spreadsheet would run as a formula is exported as plain text', async () => {
  const { transactions, csv } = await setup();
  await transactions.create({ ...LUNCH, note: '=HYPERLINK("http://example.com")' });
  const [, row] = parseCsv((await csv.exportAll()).text);
  assert.equal(row?.at(-1), '\'=HYPERLINK("http://example.com")');
});

test('the preview reports what an import would do without changing anything', async () => {
  const { csv, count, categories, accounts } = await setup();
  const before = await categories.list();
  const text = `${HEADER}\n2026-01-01,expense,5,PHP,Pets,Wallet,\n2026-01-02,income,7.25,PHP,salary,wallet,Pay`;
  assert.deepEqual(await csv.preview(text), {
    newTransactions: 2,
    duplicates: 0,
    newCategories: [{ name: 'Pets', type: 'expense' }],
    newAccounts: [{ name: 'Wallet', currencyCode: 'PHP' }],
    problems: [],
  });
  assert.equal(await count(), 0);
  assert.deepEqual(await categories.list(), before);
  assert.deepEqual(await accounts.list(), []);
});

test('columns can be in any order, in any case, with extra ones ignored', async () => {
  const { csv, transactions } = await setup();
  await csv.import('Category,AMOUNT,Mood,Currency,Type,Date\nfood,12.5,happy,php,Expense,2026-01-01\n\n');
  const [entry] = await transactions.list();
  assert.equal(entry?.amountMinor, 1250);
  assert.equal(entry?.categoryId, 'builtin-expense-food');
  assert.equal(entry?.currencyCode, 'PHP');
});

test('importing the same file again adds nothing', async () => {
  const { csv, count } = await setup();
  const text = `${HEADER}\n2026-01-01,expense,5,PHP,Food,,Coffee\n2026-01-01,expense,5,PHP,Food,,Coffee`;
  // Two identical purchases in one file are both real.
  assert.equal((await csv.import(text)).newTransactions, 2);
  const again = await csv.import(text);
  assert.equal(again.newTransactions, 0);
  assert.equal(again.duplicates, 2);
  assert.equal(await count(), 2);
});

test('a stored transaction excuses only one identical row', async () => {
  const { csv, count } = await setup();
  const row = '2026-01-01,expense,5,PHP,Food,,Coffee';
  await csv.import(`${HEADER}\n${row}`);
  const { newTransactions, duplicates } = await csv.import(`${HEADER}\n${row}\n${row}`);
  assert.deepEqual({ newTransactions, duplicates }, { newTransactions: 1, duplicates: 1 });
  assert.equal(await count(), 2);
});

test('every problem is reported by row and nothing is imported', async () => {
  const { csv, count, accounts, categories } = await setup();
  await accounts.create({ name: 'Dollars', accountType: 'bank', currencyCode: 'USD', openingBalanceMinor: 0 });
  await categories.setArchived('builtin-expense-health', true);
  const text = [
    HEADER,
    '2026-01-01,expense,5,PHP,Food,,fine',
    '01/02/2026,expense,5,PHP,Food,,',
    '2026-01-01,expense,"1,000",PHP,Food,,',
    '2026-01-01,expense,-5,PHP,Food,,',
    '2026-01-01,transfer,5,PHP,Food,,',
    '2026-01-01,expense,5,XXX,Food,,',
    '2026-01-01,expense,5,PHP,,,',
    '2026-01-01,expense,5,PHP,Food,Dollars,',
    '2026-01-01,expense,5,PHP,Health,,',
    '2026-01-01,expense,5,PHP,Food,,too,many',
    '2026-01-01,expense,5,PHP,NewOne,NewAccount,',
    '2026-01-01,expense,5,USD,NewOne,NewAccount,',
  ].join('\n');
  const { problems } = await csv.preview(text);
  assert.deepEqual(problems.map((problem) => problem.row), [3, 4, 5, 6, 7, 8, 9, 10, 11, 13]);
  await assert.rejects(csv.import(text), /Row 3/);
  assert.equal(await count(), 0);
  assert.ok(!(await categories.list()).some((category) => category.name === 'NewOne'));
});

test('a file that already matches is not blocked by a category archived since', async () => {
  const { csv, categories } = await setup();
  const text = `${HEADER}\n2026-01-01,expense,5,PHP,Food,,`;
  await csv.import(text);
  await categories.setArchived('builtin-expense-food', true);
  assert.deepEqual((await csv.preview(text)).problems, []);
});

test('file bytes are read as UTF-8, and any other encoding is refused', () => {
  assert.equal(decodeCsv(new TextEncoder().encode('Café,₱')), 'Café,₱');
  // "Café" as written by Excel's plain "CSV" option (Windows-1252), then as UTF-16.
  assert.throws(() => decodeCsv(Uint8Array.of(0x43, 0x61, 0x66, 0xe9)), /UTF-8/);
  assert.throws(() => decodeCsv(Uint8Array.of(0xff, 0xfe, 0x43, 0x00)), /UTF-8/);
});

test('a file without the required columns is refused', async () => {
  const { csv } = await setup();
  await assert.rejects(csv.preview('date;type;amount\n1;2;3'), /columns/);
  await assert.rejects(csv.preview(''), /columns/);
});
