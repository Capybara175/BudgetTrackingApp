import { useState } from 'react';
import { View } from 'react-native';

import { toIsoDate } from '../domain/date.ts';
import { periodContaining, type PeriodKind, type PeriodRules } from '../domain/period.ts';
import type { TransactionFilter } from '../domain/transaction-filter.ts';
import type { Account, Category } from '../domain/types.ts';
import { useDisplay } from './display.tsx';
import { Button, Text, TextInput } from './elements.tsx';
import { Options } from './shared.tsx';
import { SourceFilters } from './SourceFilters.tsx';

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
  const { t, labelOf, styles } = useDisplay();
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

  const active = [filter.type, filter.categoryId, filter.accountId, filter.currencyCode].filter(Boolean).length;

  const moreFilters = (
    <>
      <Options
        options={[
          { value: undefined, label: t('any type') },
          { value: 'expense', label: t('expense') },
          { value: 'income', label: t('income') },
        ]}
        selected={filter.type}
        // A category belongs to one type, so keeping it could leave a filter that matches nothing.
        onSelect={(type) => change({ type, categoryId: undefined })}
      />
      <Options
        options={[
          { value: undefined, label: t('any category') },
          ...categories
            .filter((category) => filter.type === undefined || category.type === filter.type)
            .map((category) => ({ value: category.id, label: labelOf(category) })),
        ]}
        selected={filter.categoryId}
        onSelect={(categoryId) => change({ categoryId })}
      />
      <SourceFilters selected={filter} accounts={accounts} currencies={currencies} onChange={change} />
    </>
  );

  return (
    <>
      <Text style={styles.heading}>{t('Filters')}</Text>
      <View style={styles.row}>
        {periodButton(t('This week'), 'week')}
        {periodButton(t('This month'), 'month')}
        {periodButton(t('Last month'), 'month', -1)}
        <Button title={t('All dates')} onPress={() => change({ from: undefined, to: undefined })} />
      </View>
      <View style={styles.row}>
        <TextInput
          style={[styles.input, styles.grow]}
          accessibilityLabel={t('Start date')}
          placeholder={t('From (YYYY-MM-DD)')}
          keyboardType="numbers-and-punctuation"
          value={filter.from ?? ''}
          onChangeText={(text) => change({ from: typed(text) })}
        />
        <TextInput
          style={[styles.input, styles.grow]}
          accessibilityLabel={t('End date')}
          placeholder={t('To (YYYY-MM-DD)')}
          keyboardType="numbers-and-punctuation"
          value={filter.to ?? ''}
          onChangeText={(text) => change({ to: typed(text) })}
        />
      </View>
      <Button
        title={
          active > 0
            ? t(showsMore ? 'Fewer filters ({count} on)' : 'More filters ({count} on)', { count: active })
            : t(showsMore ? 'Fewer filters' : 'More filters')
        }
        onPress={() => setShowsMore(!showsMore)}
      />
      {showsMore ? moreFilters : null}
    </>
  );
}
