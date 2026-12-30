import { useState } from 'react';
import { Button, Text, TextInput, View } from 'react-native';

import { toIsoDate } from '../domain/date.ts';
import { periodContaining, type PeriodKind, type PeriodRules } from '../domain/period.ts';
import type { TransactionFilter } from '../domain/transaction-filter.ts';
import type { Account, Category } from '../domain/types.ts';
import { labelOf, Options, styles } from './shared.tsx';

interface Props {
  filter: TransactionFilter;
  /** Including archived ones, so that past transactions can still be found. */
  categories: Category[];
  accounts: Account[];
  /** Codes of the currencies that transactions use. */
  currencies: string[];
  /** Null until loaded. */
  periodRules: PeriodRules | null;
  onChange(filter: TransactionFilter): void;
}

export function TransactionFilters({ filter, categories, accounts, currencies, periodRules, onChange }: Props) {
  const [showsMore, setShowsMore] = useState(false);
  const change = (fields: Partial<TransactionFilter>) => onChange({ ...filter, ...fields });
  const typed = (text: string) => text.trim() || undefined;

  const periodButton = (title: string, kind: PeriodKind, offset = 0) => (
    <Button
      title={title}
      disabled={periodRules === null}
      onPress={() => {
        if (periodRules) change(periodContaining(toIsoDate(new Date()), kind, periodRules, offset));
      }}
    />
  );

  // The chosen one stays visible even if its last transaction has just been deleted.
  const currencyOptions = [...new Set([...currencies, ...(filter.currencyCode ? [filter.currencyCode] : [])])].sort();

  const active = [filter.type, filter.categoryId, filter.accountId, filter.currencyCode].filter(Boolean).length;

  const moreFilters = (
    <>
      <Options
        options={[
          { value: undefined, label: 'any type' },
          { value: 'expense', label: 'expense' },
          { value: 'income', label: 'income' },
        ]}
        selected={filter.type}
        // A category belongs to one type, so keeping it could leave a filter that matches nothing.
        onSelect={(type) => change({ type, categoryId: undefined })}
      />
      <Options
        options={[
          { value: undefined, label: 'any category' },
          ...categories
            .filter((category) => filter.type === undefined || category.type === filter.type)
            .map((category) => ({ value: category.id, label: labelOf(category) })),
        ]}
        selected={filter.categoryId}
        onSelect={(categoryId) => change({ categoryId })}
      />
      {accounts.length > 0 ? (
        <Options
          options={[
            { value: undefined, label: 'any account' },
            ...accounts.map((account) => ({ value: account.id, label: labelOf(account) })),
          ]}
          selected={filter.accountId}
          onSelect={(accountId) => {
            const account = accounts.find(({ id }) => id === accountId);
            // An account has one currency, so another one would leave a filter that matches nothing.
            const isOther = account && filter.currencyCode && account.currencyCode !== filter.currencyCode;
            change({ accountId, ...(isOther && { currencyCode: undefined }) });
          }}
        />
      ) : null}
      {currencyOptions.length > 1 || filter.currencyCode ? (
        <Options
          options={[
            { value: undefined, label: 'any currency' },
            ...currencyOptions.map((code) => ({ value: code, label: code })),
          ]}
          selected={filter.currencyCode}
          onSelect={(currencyCode) => {
            const account = accounts.find(({ id }) => id === filter.accountId);
            const isOther = account && currencyCode && account.currencyCode !== currencyCode;
            change({ currencyCode, ...(isOther && { accountId: undefined }) });
          }}
        />
      ) : null}
    </>
  );

  return (
    <>
      <Text style={styles.heading}>Filters</Text>
      <View style={styles.row}>
        {periodButton('This week', 'week')}
        {periodButton('This month', 'month')}
        {periodButton('Last month', 'month', -1)}
        <Button title="All dates" onPress={() => change({ from: undefined, to: undefined })} />
      </View>
      <View style={styles.row}>
        <TextInput
          style={[styles.input, styles.grow]}
          accessibilityLabel="Start date"
          placeholder="From (YYYY-MM-DD)"
          keyboardType="numbers-and-punctuation"
          value={filter.from ?? ''}
          onChangeText={(text) => change({ from: typed(text) })}
        />
        <TextInput
          style={[styles.input, styles.grow]}
          accessibilityLabel="End date"
          placeholder="To (YYYY-MM-DD)"
          keyboardType="numbers-and-punctuation"
          value={filter.to ?? ''}
          onChangeText={(text) => change({ to: typed(text) })}
        />
      </View>
      <Button
        title={`${showsMore ? 'Fewer' : 'More'} filters${active > 0 ? ` (${active} on)` : ''}`}
        onPress={() => setShowsMore(!showsMore)}
      />
      {showsMore ? moreFilters : null}
    </>
  );
}
