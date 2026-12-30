import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isSupportedCurrency, minorUnitDigits } from '../src/domain/currency.ts';

test('minor-unit digits follow each currency', () => {
  assert.deepEqual(['PHP', 'JPY', 'KWD'].map(minorUnitDigits), [2, 0, 3]);
});

test('unknown, lowercase and inherited-property names are not currencies', () => {
  for (const code of ['ZZZ', 'php', '', 'constructor']) assert.equal(isSupportedCurrency(code), false);
  assert.throws(() => minorUnitDigits('ZZZ'), /Unsupported currency/);
});
