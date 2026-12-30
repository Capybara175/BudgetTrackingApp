import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createDatabase } from '../src/db/database.ts';
import { initializeDatabase } from '../src/db/initialize.ts';
import { migrate } from '../src/db/migrate.ts';
import { migrations } from '../src/db/migrations.ts';
import { displayAmount, HIDDEN_AMOUNT } from '../src/domain/display.ts';
import { DEFAULT_DISPLAY, DEFAULT_REMINDERS, type DisplaySettings } from '../src/domain/types.ts';
import { createBackupRepository } from '../src/repositories/backup.ts';
import { createSettingsRepository } from '../src/repositories/settings.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

const CHANGED: DisplaySettings = {
  numberFormat: 'point', hidesZeroDecimals: true, appearance: 'dark', language: 'fil', hidesAmounts: true, usesHaptics: false,
};

const displayOf = async (settings: ReturnType<typeof createSettingsRepository>) => {
  const all = await settings.get();
  return Object.fromEntries(Object.keys(DEFAULT_DISPLAY).map((key) => [key, all[key as keyof DisplaySettings]]));
};

const shown: [minor: number, code: string, settings: Partial<DisplaySettings>, text: string][] = [
  [123456789, 'PHP', {}, '1234567.89'],
  [123456789, 'PHP', { numberFormat: 'comma' }, '1,234,567.89'],
  [123456789, 'PHP', { numberFormat: 'point' }, '1.234.567,89'],
  [123456789, 'PHP', { numberFormat: 'space' }, '1\u00a0234\u00a0567.89'],
  [99999, 'PHP', { numberFormat: 'comma' }, '999.99'],
  [-100000, 'PHP', { numberFormat: 'comma' }, '-1,000.00'],
  [1234567, 'JPY', { numberFormat: 'comma' }, '1,234,567'],
  [1234567, 'KWD', { numberFormat: 'point' }, '1.234,567'],
  [10000, 'PHP', { hidesZeroDecimals: true }, '100'],
  [10050, 'PHP', { hidesZeroDecimals: true }, '100.50'],
  [10001, 'PHP', { hidesZeroDecimals: true }, '100.01'],
  [100000, 'PHP', { hidesZeroDecimals: true, numberFormat: 'point' }, '1.000'],
  [1000, 'JPY', { hidesZeroDecimals: true }, '1000'],
  [0, 'PHP', { hidesZeroDecimals: true }, '0'],
  [Number.MAX_SAFE_INTEGER, 'PHP', { numberFormat: 'comma' }, '90,071,992,547,409.91'],
];
for (const [minor, code, settings, text] of shown) {
  test(`${minor} ${code} is shown as ${text} with ${JSON.stringify(settings)}`, () => {
    assert.equal(displayAmount(minor, code, { ...DEFAULT_DISPLAY, ...settings }), text);
  });
}

test('a hidden amount shows nothing about its size, sign or currency', () => {
  const hidden = { ...DEFAULT_DISPLAY, hidesAmounts: true };
  for (const minor of [0, -5, 123456789]) assert.equal(displayAmount(minor, 'PHP', hidden), HIDDEN_AMOUNT);
  assert.doesNotMatch(HIDDEN_AMOUNT, /[\d-]/);
});

test('every display setting survives closing and reopening the database', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'budget-'));
  try {
    const path = join(folder, 'test.db');
    const first = openNodeConnection(path);
    const settings = createSettingsRepository(await initializeDatabase(first));
    assert.deepEqual(await displayOf(settings), DEFAULT_DISPLAY);
    for (const [key, value] of Object.entries(CHANGED)) await settings.setDisplay({ [key]: value });
    first.close();
    const second = openNodeConnection(path);
    assert.deepEqual(await displayOf(createSettingsRepository(await initializeDatabase(second))), CHANGED);
    second.close();
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('changing one display setting leaves everything else alone', async () => {
  const settings = createSettingsRepository(await initializeDatabase(openNodeConnection()));
  await settings.setPreferredCurrency('PHP');
  await settings.setPeriodRules({ monthStartDay: 15, firstDayOfWeek: 0 });
  await settings.setDisplay({ language: 'fil' });
  await settings.setDisplay({});
  assert.deepEqual(await settings.get(), {
    ...DEFAULT_DISPLAY, ...DEFAULT_REMINDERS, language: 'fil', preferredCurrencyCode: 'PHP', monthStartDay: 15, firstDayOfWeek: 0,
  });
});

test('an unknown display value is refused', async () => {
  const settings = createSettingsRepository(await initializeDatabase(openNodeConnection()));
  for (const bad of [{ language: 'xx' }, { numberFormat: 'other' }, { appearance: 'pink' }]) {
    await assert.rejects(settings.setDisplay(bad as unknown as Partial<DisplaySettings>));
  }
  assert.deepEqual(await displayOf(settings), DEFAULT_DISPLAY);
});

test('upgrading a version 7 database keeps the settings and adds the defaults', async () => {
  const db = createDatabase(openNodeConnection());
  await migrate(db, migrations.slice(0, 7));
  await db.run("UPDATE settings SET preferred_currency_code = 'PHP', month_start_day = 15");
  await migrate(db, migrations);
  assert.deepEqual(await createSettingsRepository(db).get(), {
    ...DEFAULT_DISPLAY, ...DEFAULT_REMINDERS, preferredCurrencyCode: 'PHP', monthStartDay: 15, firstDayOfWeek: 1,
  });
});

test('a backup keeps the display settings, and a version 5 backup gets the defaults', async () => {
  const db = await initializeDatabase(openNodeConnection());
  const settings = createSettingsRepository(db);
  const backup = createBackupRepository(db);
  await settings.setDisplay(CHANGED);
  const text = await backup.create();
  await settings.setDisplay(DEFAULT_DISPLAY);
  await backup.restore(text);
  assert.deepEqual(await displayOf(settings), CHANGED);

  const file = JSON.parse(text);
  assert.equal(file.version, 7);
  file.version = 5;
  for (const column of ['number_format', 'hides_zero_decimals', 'appearance', 'language', 'hides_amounts', 'uses_haptics']) {
    assert.ok(delete file.tables.settings[0][column]);
  }
  await backup.restore(JSON.stringify(file));
  assert.deepEqual(await displayOf(settings), DEFAULT_DISPLAY);
});
