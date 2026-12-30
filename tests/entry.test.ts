import assert from 'node:assert/strict';
import { test } from 'node:test';

import { monthWeeks, moveMonth } from '../src/domain/calendar.ts';
import { pressKey, type KeypadKey } from '../src/domain/keypad.ts';
import { parseAmount } from '../src/domain/money.ts';

const type = (keys: string, currencyCode: string, start = '') =>
  [...keys].reduce((text, key) => pressKey(text, (key === '<' ? 'back' : key) as KeypadKey, currencyCode), start);

const typed: [keys: string, currencyCode: string, result: string][] = [
  ['120.50', 'PHP', '120.50'],
  ['1.2.3', 'PHP', '1.23'],
  ['1.239', 'PHP', '1.23'],
  ['1.2345', 'KWD', '1.234'],
  ['50.5', 'JPY', '505'],
  ['.5', 'PHP', '0.5'],
  ['005', 'PHP', '5'],
  ['0.05', 'PHP', '0.05'],
  ['12<3', 'PHP', '13'],
  ['<', 'PHP', ''],
];
for (const [keys, currencyCode, result] of typed) {
  test(`typing ${keys} in ${currencyCode} gives "${result}"`, () => assert.equal(type(keys, currencyCode), result));
}

test('clear removes the whole amount', () => assert.equal(pressKey('120.50', 'clear', 'PHP'), ''));

test('the keypad cannot make an amount that is too large to save', () => {
  const text = type('9'.repeat(30), 'PHP');
  assert.equal(parseAmount(text, 'PHP'), Number(`${text}00`));
  assert.equal(pressKey(text, '9', 'PHP'), text);
});

test('an amount can be typed before the currency is known', () => {
  assert.equal(type('12.345', ''), '12.345');
  assert.equal(type('12.5', 'PH'), '12.5');
});

test('a month is laid out in weeks from the chosen first day', () => {
  const fromMonday = monthWeeks('2026-02', 1);
  assert.deepEqual(fromMonday[0], [null, null, null, null, null, null, '2026-02-01']);
  assert.deepEqual(fromMonday.at(-1), ['2026-02-23', '2026-02-24', '2026-02-25', '2026-02-26', '2026-02-27', '2026-02-28', null]);
  const fromSunday = monthWeeks('2026-02', 0);
  assert.equal(fromSunday.length, 4);
  assert.equal(fromSunday[0]?.[0], '2026-02-01');
});

test('every month shows each of its days once, in full weeks', () => {
  for (let first = 0; first < 7; first += 1) {
    for (const [month, days] of [['2028-02', 29], ['2026-12', 31], ['2027-04', 30]] as const) {
      const weeks = monthWeeks(month, first);
      assert.ok(weeks.every((week) => week.length === 7));
      const dates = weeks.flat().filter((date) => date !== null);
      assert.equal(dates.length, days);
      assert.equal(new Set(dates).size, days);
      assert.equal(dates.at(-1), `${month}-${days}`);
    }
  }
});

test('moving by a month crosses the year', () => {
  assert.equal(moveMonth('2026-12', 1), '2027-01');
  assert.equal(moveMonth('2026-01', -1), '2025-12');
  assert.equal(moveMonth('2026-05', -12), '2025-05');
});
