import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ValidationError } from '../src/domain/errors.ts';
import { formatAmount, parseAmount, parseBalance } from '../src/domain/money.ts';

const accepted: [text: string, currency: string, minor: number][] = [
  ['10.50', 'PHP', 1050],
  ['10.5', 'PHP', 1050],
  [' 10 ', 'PHP', 1000],
  ['0.01', 'PHP', 1],
  ['500', 'JPY', 500],
  ['1.234', 'KWD', 1234],
  // 1.15 * 100 is 114.99999999999999 in floating point.
  ['1.15', 'PHP', 115],
  ['90071992547409.91', 'PHP', Number.MAX_SAFE_INTEGER],
];
for (const [text, currency, minor] of accepted) {
  test(`"${text}" ${currency} is ${minor} minor units`, () => assert.equal(parseAmount(text, currency), minor));
}

const rejected: [text: string, currency: string, error: RegExp][] = [
  ['1.005', 'PHP', /at most 2 decimal/],
  ['500.5', 'JPY', /no decimal/],
  ['1,234.50', 'PHP', /digits/],
  ['10,50', 'PHP', /digits/],
  ['-5', 'PHP', /digits/],
  ['1e3', 'PHP', /digits/],
  ['', 'PHP', /digits/],
  ['0.00', 'PHP', /greater than zero/],
  ['90071992547409.92', 'PHP', /too large/],
];
for (const [text, currency, error] of rejected) {
  test(`"${text}" ${currency} is rejected`, () => assert.throws(() => parseAmount(text, currency), error));
}

test('amounts are formatted with the digits of their currency', () => {
  assert.equal(formatAmount(1050, 'PHP'), '10.50');
  assert.equal(formatAmount(5, 'PHP'), '0.05');
  assert.equal(formatAmount(500, 'JPY'), '500');
  assert.equal(formatAmount(1234, 'KWD'), '1.234');
  assert.equal(formatAmount(-5, 'PHP'), '-0.05');
});

test('a balance may also be zero, negative or blank', () => {
  assert.equal(parseBalance('0', 'PHP'), 0);
  assert.equal(parseBalance('-1500.5', 'PHP'), -150_050);
  assert.equal(parseBalance('20', 'JPY'), 20);
  assert.equal(parseBalance(' ', 'PHP'), 0);
  // -0 would be a different value to strict comparisons.
  assert.ok(Object.is(parseBalance('-0.00', 'PHP'), 0));
});

test('a balance follows the same strict format as an amount', () => {
  for (const text of ['1.005', '1,000', '--5', '- 5', '-', 'abc', '-90071992547409.92']) {
    assert.throws(() => parseBalance(text, 'PHP'), ValidationError, text);
  }
});
