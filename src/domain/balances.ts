interface Balance {
  balanceMinor: number;
  setAsideMinor: number;
  availableMinor: number;
}

export interface CombinedBalance {
  currencyCode: string;
  /** Null if a total is too large to show exactly. */
  totals: Balance | null;
}

/** One entry per currency, by currency code. Archived accounts are left out; nothing is converted. */
export function combineBalances(
  accounts: readonly (Balance & { currencyCode: string; isArchived: boolean })[],
): CombinedBalance[] {
  const open = accounts.filter((account) => !account.isArchived);
  return [...new Set(open.map((account) => account.currencyCode))].sort().map((currencyCode) => {
    const sum = (field: keyof Balance) =>
      Number(
        open
          .filter((account) => account.currencyCode === currencyCode)
          // Exact at every step, whatever the order of the accounts.
          .reduce((total, account) => total + BigInt(account[field]), 0n),
      );
    const totals = {
      balanceMinor: sum('balanceMinor'),
      setAsideMinor: sum('setAsideMinor'),
      availableMinor: sum('availableMinor'),
    };
    return { currencyCode, totals: Object.values(totals).every(Number.isSafeInteger) ? totals : null };
  });
}
