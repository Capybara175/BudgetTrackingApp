import { minorUnitDigits } from './currency.ts';
import { ValidationError } from './errors.ts';

/**
 * Converts a typed amount to integer minor units. It must be greater than zero.
 *
 * Nothing is rounded: more decimals than the currency has is an error. Commas are refused because
 * "1,234" means different amounts in different countries.
 */
export function parseAmount(text: string, currencyCode: string): number {
  const minor = parseMinor(text.trim(), currencyCode, 'amountMinor');
  if (minor === 0) throw invalid('amountMinor', 'Amount must be greater than zero');
  return minor;
}

/** Like `parseAmount`, but may be zero or negative (money owed). Blank means zero. */
export function parseBalance(text: string, currencyCode: string): number {
  const trimmed = text.trim();
  if (trimmed === '') return 0;
  const isNegative = trimmed.startsWith('-');
  const minor = parseMinor(isNegative ? trimmed.slice(1) : trimmed, currencyCode, 'openingBalanceMinor');
  return isNegative && minor !== 0 ? -minor : minor;
}

const invalid = (field: string, message: string) => new ValidationError([{ field, message }]);

/** Works on the text itself, so floating-point arithmetic never touches the amount. */
function parseMinor(text: string, currencyCode: string, field: string): number {
  const digits = minorUnitDigits(currencyCode);
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw invalid(field, 'Enter the amount using digits and a decimal point only, such as 1234.50');

  const [, whole = '', fraction = ''] = match;
  if (fraction.length > digits) {
    throw invalid(
      field,
      digits === 0 ? 'This currency has no decimal places' : `This currency has at most ${digits} decimal places`,
    );
  }

  const minor = Number(whole + fraction.padEnd(digits, '0'));
  if (!Number.isSafeInteger(minor)) throw invalid(field, 'Amount is too large');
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

/** Rounded down, so that 100 always means that the whole is reached. Can be more than 100. */
export const percentOf = (partMinor: number, wholeMinor: number) =>
  Number((BigInt(partMinor) * 100n) / BigInt(wholeMinor));

/**
 * What is left of the income after expenses, as a whole percentage. Negative when more was spent, and
 * null without income. Rounded down, so that 0 never hides spending too much.
 */
export function incomeLeftPercent(incomeMinor: number, expenseMinor: number): number | null {
  if (incomeMinor === 0) return null;
  const left = (BigInt(incomeMinor) - BigInt(expenseMinor)) * 100n;
  const percent = left / BigInt(incomeMinor);
  return Number(left < 0n && left % BigInt(incomeMinor) !== 0n ? percent - 1n : percent);
}
