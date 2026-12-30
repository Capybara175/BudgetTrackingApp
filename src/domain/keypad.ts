import { isSupportedCurrency, minorUnitDigits } from './currency.ts';

export const KEYPAD_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['.', '0', 'back'],
] as const;
export type KeypadKey = (typeof KEYPAD_ROWS)[number][number] | 'clear';

/** The amount text after a key. A key that could not lead to a valid amount changes nothing. */
export function pressKey(text: string, key: KeypadKey, currencyCode: string): string {
  if (key === 'clear') return '';
  if (key === 'back') return text.slice(0, -1);

  const code = currencyCode.trim().toUpperCase();
  // Until the currency is known nothing is held back; the amount is checked again on saving.
  const maxDecimals = isSupportedCurrency(code) ? minorUnitDigits(code) : Infinity;
  const [whole = '', decimals] = text.split('.');
  if (key === '.') return decimals !== undefined || maxDecimals === 0 ? text : `${whole || '0'}.`;
  if (decimals !== undefined) return decimals.length < maxDecimals ? text + key : text;

  const next = whole === '0' ? key : whole + key;
  const padding = maxDecimals === Infinity ? 0 : maxDecimals;
  return Number.isSafeInteger(Number(next + '9'.repeat(padding))) ? next : text;
}
