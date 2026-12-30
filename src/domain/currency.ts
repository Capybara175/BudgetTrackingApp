/**
 * Supported currencies, grouped by how many decimal digits their minor unit has (ISO 4217).
 * Changing the digits of a currency already in use would change the meaning of stored amounts,
 * so that needs a data migration.
 */
const CODES_BY_DIGITS: readonly (readonly [digits: number, codes: string])[] = [
  [0, 'BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF'],
  [
    2,
    'AED ALL AMD ARS AUD AZN BAM BBD BDT BND BOB BRL BSD BWP BZD CAD CHF CNY COP CRC CZK DKK DOP DZD ' +
      'EGP ETB EUR FJD GBP GEL GHS GTQ HKD HNL HUF IDR ILS INR JMD KES KGS KHR KZT LAK LBP LKR MAD MDL ' +
      'MKD MMK MNT MOP MUR MVR MXN MYR NAD NGN NIO NOK NPR NZD PAB PEN PGK PHP PKR PLN QAR RON RSD RUB ' +
      'SAR SEK SGD THB TRY TTD TWD TZS UAH USD UYU UZS XCD ZAR ZMW',
  ],
  [3, 'BHD IQD JOD KWD LYD OMR TND'],
];

const DIGITS = new Map(
  CODES_BY_DIGITS.flatMap(([digits, codes]) => codes.split(' ').map((code) => [code, digits] as const)),
);

export function isSupportedCurrency(code: string): boolean {
  return DIGITS.has(code);
}

/** Decimal digits in the currency's minor unit: PHP 2, JPY 0, KWD 3. */
export function minorUnitDigits(code: string): number {
  const digits = DIGITS.get(code);
  if (digits === undefined) throw new Error('Unsupported currency code');
  return digits;
}
