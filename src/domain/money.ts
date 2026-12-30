import { minorUnitDigits } from './currency.ts';
import { ValidationError } from './errors.ts';

const invalid = (message: string) => new ValidationError([{ field: 'amountMinor', message }]);

/**
 * Converts a typed amount to integer minor units without floating-point arithmetic.
 *
 * Nothing is rounded: more decimals than the currency has is an error. Commas are refused because
 * "1,234" means different amounts in different countries.
 */
export function parseAmount(text: string, currencyCode: string): number {
  const digits = minorUnitDigits(currencyCode);
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!match) throw invalid('Enter the amount using digits and a decimal point only, such as 1234.50');

  const [, whole = '', fraction = ''] = match;
  if (fraction.length > digits) {
    throw invalid(
      digits === 0 ? 'This currency has no decimal places' : `This currency has at most ${digits} decimal places`,
    );
  }

  const minor = Number(whole + fraction.padEnd(digits, '0'));
  if (minor === 0) throw invalid('Amount must be greater than zero');
  if (!Number.isSafeInteger(minor)) throw invalid('Amount is too large');
  return minor;
}

/** Plain decimal text without currency symbol or grouping; `parseAmount` accepts it back. */
export function formatAmount(minor: number, currencyCode: string): string {
  const digits = minorUnitDigits(currencyCode);
  const sign = minor < 0 ? '-' : '';
  const text = String(Math.abs(minor)).padStart(digits + 1, '0');
  if (digits === 0) return sign + text;
  return `${sign}${text.slice(0, -digits)}.${text.slice(-digits)}`;
}
