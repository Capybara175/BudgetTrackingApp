import { minorUnitDigits } from './currency.ts';
import { formatAmount } from './money.ts';
import type { DisplaySettings } from './types.ts';

/** Always the same, so that it tells nothing about the size or the sign of the amount. */
export const HIDDEN_AMOUNT = '••••';

const SEPARATORS = {
  plain: { group: '', decimal: '.' },
  comma: { group: ',', decimal: '.' },
  point: { group: '.', decimal: ',' },
  // Does not break, so that an amount is never split over two lines.
  space: { group: '\u00a0', decimal: '.' },
} as const;

/** An amount as the user wants to see it. Only for showing: forms and CSV files use `formatAmount`. */
export function displayAmount(minor: number, currencyCode: string, settings: DisplaySettings): string {
  if (settings.hidesAmounts) return HIDDEN_AMOUNT;
  const { group, decimal } = SEPARATORS[settings.numberFormat];
  const digits = minorUnitDigits(currencyCode);
  const [whole = '', fraction = ''] = formatAmount(minor, currencyCode).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, group);
  const isWhole = digits === 0 || (settings.hidesZeroDecimals && /^0+$/.test(fraction));
  return isWhole ? grouped : grouped + decimal + fraction;
}
