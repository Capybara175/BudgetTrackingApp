import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createDatabase } from '../src/db/database.ts';
import { initializeDatabase } from '../src/db/initialize.ts';
import { migrate } from '../src/db/migrate.ts';
import { migrations } from '../src/db/migrations.ts';
import { ValidationError } from '../src/domain/errors.ts';
import { DEFAULT_DISPLAY, DEFAULT_REMINDERS } from '../src/domain/types.ts';
import { createSettingsRepository } from '../src/repositories/settings.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

const setup = async () => createSettingsRepository(await initializeDatabase(openNodeConnection()));

const DEFAULTS = { ...DEFAULT_DISPLAY, ...DEFAULT_REMINDERS, preferredCurrencyCode: null, monthStartDay: 1, firstDayOfWeek: 1 };

test('no currency is assumed before the user chooses one', async () => {
  assert.deepEqual(await (await setup()).get(), DEFAULTS);
});

test('the preferred currency can be saved and then changed', async () => {
  const settings = await setup();
  await settings.setPreferredCurrency('PHP');
  await settings.setPreferredCurrency('JPY');
  assert.deepEqual(await settings.get(), { ...DEFAULTS, preferredCurrencyCode: 'JPY' });
});

test('an unsupported currency is refused and the old value kept', async () => {
  const settings = await setup();
  await settings.setPreferredCurrency('PHP');
  await assert.rejects(settings.setPreferredCurrency('ZZZ'), /Unsupported currency/);
  assert.deepEqual(await settings.get(), { ...DEFAULTS, preferredCurrencyCode: 'PHP' });
});

test('upgrading a version 4 database keeps the currency and starts periods on the 1st and on Monday', async () => {
  const db = createDatabase(openNodeConnection());
  await migrate(db, migrations.slice(0, 4));
  await db.run("UPDATE settings SET preferred_currency_code = 'PHP'");
  await migrate(db, migrations);
  assert.deepEqual(await createSettingsRepository(db).get(), { ...DEFAULTS, preferredCurrencyCode: 'PHP' });
});

test('the start of the month and of the week can be changed', async () => {
  const settings = await setup();
  await settings.setPeriodRules({ monthStartDay: 31, firstDayOfWeek: 0 });
  assert.deepEqual(await settings.get(), { ...DEFAULTS, monthStartDay: 31, firstDayOfWeek: 0 });
});

test('impossible period settings are refused and the old ones kept', async () => {
  const settings = await setup();
  for (const rules of [
    { monthStartDay: 0, firstDayOfWeek: 1 },
    { monthStartDay: 32, firstDayOfWeek: 1 },
    { monthStartDay: 1.5, firstDayOfWeek: 1 },
    { monthStartDay: 1, firstDayOfWeek: 7 },
    { monthStartDay: 1, firstDayOfWeek: -1 },
  ]) {
    await assert.rejects(settings.setPeriodRules(rules), ValidationError);
  }
  assert.deepEqual(await settings.get(), DEFAULTS);
});
