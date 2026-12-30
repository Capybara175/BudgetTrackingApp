import type { TransactionFilter } from '../domain/transaction-filter.ts';
import type { Account } from '../domain/types.ts';
import { useDisplay } from './display.tsx';
import { Options } from './shared.tsx';

type Source = Pick<TransactionFilter, 'accountId' | 'currencyCode'>;

interface Props {
  selected: Source;
  /** Including archived ones, so that past transactions can still be found. */
  accounts: Account[];
  /** Codes of the currencies that transactions use. */
  currencies: string[];
  onChange(source: Source): void;
}

/** Chooses an account and a currency. Used wherever both can be chosen, so that they behave the same. */
export function SourceFilters({ selected, accounts, currencies, onChange }: Props) {
  const { t, labelOf } = useDisplay();
  const { accountId, currencyCode } = selected;
  // The chosen one stays visible even if its last transaction has just been deleted.
  const codes = [...new Set([...currencies, ...(currencyCode ? [currencyCode] : [])])].sort();

  // An account has one currency, so another one would leave a choice that matches nothing.
  const differs = (id: string | undefined, code: string | undefined) => {
    const account = accounts.find((candidate) => candidate.id === id);
    return account !== undefined && code !== undefined && account.currencyCode !== code;
  };

  return (
    <>
      {accounts.length > 0 ? (
        <Options
          options={[
            { value: undefined, label: t('any account') },
            ...accounts.map((account) => ({ value: account.id, label: labelOf(account) })),
          ]}
          selected={accountId}
          onSelect={(id) => onChange({ accountId: id, currencyCode: differs(id, currencyCode) ? undefined : currencyCode })}
        />
      ) : null}
      {codes.length > 1 || currencyCode ? (
        <Options
          options={[{ value: undefined, label: t('any currency') }, ...codes.map((code) => ({ value: code, label: code }))]}
          selected={currencyCode}
          onSelect={(code) => onChange({ accountId: differs(accountId, code) ? undefined : accountId, currencyCode: code })}
        />
      ) : null}
    </>
  );
}
