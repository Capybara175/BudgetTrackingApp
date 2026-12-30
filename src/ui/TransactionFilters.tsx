import { Button, StyleSheet, Text, TextInput, View } from 'react-native';

import { monthRange } from '../domain/date.ts';
import type { TransactionFilter } from '../domain/transaction-filter.ts';
import type { Category, TransactionType } from '../domain/types.ts';

interface Props {
  filter: TransactionFilter;
  categories: Category[];
  onChange(filter: TransactionFilter): void;
}

const TYPE_OPTIONS: readonly [label: string, type: TransactionType | undefined][] = [
  ['any type', undefined],
  ['expense', 'expense'],
  ['income', 'income'],
];

const mark = (label: string, selected: boolean) => (selected ? `✓ ${label}` : label);

export function TransactionFilters({ filter, categories, onChange }: Props) {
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
          style={styles.input}
          accessibilityLabel="Start date"
          placeholder="From (YYYY-MM-DD)"
          keyboardType="numbers-and-punctuation"
          value={filter.from ?? ''}
          onChangeText={(text) => change({ from: typed(text) })}
        />
        <TextInput
          style={styles.input}
          accessibilityLabel="End date"
          placeholder="To (YYYY-MM-DD)"
          keyboardType="numbers-and-punctuation"
          value={filter.to ?? ''}
          onChangeText={(text) => change({ to: typed(text) })}
        />
      </View>
      <View style={styles.row}>
        {TYPE_OPTIONS.map(([label, type]) => (
          <Button
            key={label}
            title={mark(label, filter.type === type)}
            // A category belongs to one type, so keeping it could leave a filter that matches nothing.
            onPress={() => change({ type, categoryId: undefined })}
          />
        ))}
      </View>
      <View style={styles.row}>
        <Button
          title={mark('any category', filter.categoryId === undefined)}
          onPress={() => change({ categoryId: undefined })}
        />
        {categories
          .filter((category) => filter.type === undefined || category.type === filter.type)
          .map(({ id, name }) => (
            <Button key={id} title={mark(name, filter.categoryId === id)} onPress={() => change({ categoryId: id })} />
          ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  heading: { fontSize: 18, fontWeight: '600', marginTop: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: { flex: 1, borderWidth: 1, borderColor: '#888', borderRadius: 6, padding: 10, color: '#000' },
});
