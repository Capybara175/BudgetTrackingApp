import assert from 'node:assert/strict';
import { test } from 'node:test';

import { initializeDatabase } from '../src/db/initialize.ts';
import { createSettingsRepository } from '../src/repositories/settings.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

const setup = async () => createSettingsRepository(await initializeDatabase(openNodeConnection()));

test('no currency is assumed before the user chooses one', async () => {
  assert.deepEqual(await (await setup()).get(), { preferredCurrencyCode: null });
});

test('the preferred currency can be saved and then changed', async () => {
  const settings = await setup();
  await settings.setPreferredCurrency('PHP');
  await settings.setPreferredCurrency('JPY');
  assert.deepEqual(await settings.get(), { preferredCurrencyCode: 'JPY' });
});

test('an unsupported currency is refused and the old value kept', async () => {
  const settings = await setup();
  await settings.setPreferredCurrency('PHP');
  await assert.rejects(settings.setPreferredCurrency('ZZZ'), /Unsupported currency/);
  assert.deepEqual(await settings.get(), { preferredCurrencyCode: 'PHP' });
});
