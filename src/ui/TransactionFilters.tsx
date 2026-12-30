import { Button, Text, TextInput, View } from 'react-native';

import { monthRange } from '../domain/date.ts';
import type { TransactionFilter } from '../domain/transaction-filter.ts';
import type { Account, Category } from '../domain/types.ts';
import { labelOf, Options, styles } from './shared.tsx';

interface Props {
  filter: TransactionFilter;
  /** Including archived ones, so that past transactions can still be found. */
  categories: Category[];
  accounts: Account[];
  onChange(filter: TransactionFilter): void;
}

export function TransactionFilters({ filter, categories, accounts, onChange }: Props) {
  const change = (fields: Partial<TransactionFilter>) => onChange({ ...filter, ...fields });
  const typed = (text: string) => text.trim() || undefined;

  return (
    <>
      <Text style={styles.heading}>Filters</Text>
      <View style={styles.row}>
        <Button title="This month" onPress={() => change(monthRange(new Date()))} />
        <Button title="Last month" onPress={() => change(monthRange(new Date(), -1))} />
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
          onSelect={(accountId) => change({ accountId })}
        />
      ) : null}
    </>
  );
}
