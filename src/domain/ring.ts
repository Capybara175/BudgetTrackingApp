/**
 * Whole percentages that add up to exactly 100. Each is rounded down, and what is left over goes to
 * the largest remainders, the first one winning a tie. `amounts` are positive.
 */
export function shares(amounts: readonly number[]): number[] {
  // BigInt because an amount times 100 can be too large for a number to hold exactly.
  const total = amounts.reduce((sum, amount) => sum + BigInt(amount), 0n);
  const parts = amounts.map((amount, index) => {
    const scaled = BigInt(amount) * 100n;
    return { index, percent: Number(scaled / total), remainder: scaled % total };
  });
  const missing = 100 - parts.reduce((sum, { percent }) => sum + percent, 0);
  const byRemainder = [...parts].sort((a, b) =>
    a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
  );
  for (const part of byRemainder.slice(0, missing)) part.percent += 1;
  return parts.map(({ percent }) => percent);
}

/** Part of a ring, as fractions of the whole circle. For drawing only, so not exact. */
export interface RingSlice {
  start: number;
  length: number;
  /** Stands for all amounts after the first ones, together. */
  isRest: boolean;
}

/** One slice for each of the first `limit` amounts, and one for all the others. */
export function ringSlices(amounts: readonly number[], limit: number): RingSlice[] {
  const add = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0);
  const total = add(amounts);
  const slices = amounts.slice(0, limit).map((amount, index) => ({
    start: add(amounts.slice(0, index)) / total,
    length: amount / total,
    isRest: false,
  }));
  const rest = amounts.slice(limit);
  if (rest.length > 0) slices.push({ start: add(amounts.slice(0, limit)) / total, length: add(rest) / total, isRest: true });
  return slices;
}
