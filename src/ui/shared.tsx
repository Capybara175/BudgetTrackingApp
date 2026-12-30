import { Alert, Button, StyleSheet, Text, View } from 'react-native';

import type { Database } from '../db/database.ts';
import type { TransactionFilter } from '../domain/transaction-filter.ts';
import type { Frequency } from '../domain/types.ts';

export interface ScreenProps {
  db: Database;
  /** Changes when transactions were added in the background, so that the screen reads them. */
  revision: number;
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong');

/** Label for something that past transactions may still refer to. */
export const labelOf = ({ name, isArchived }: { name: string; isArchived: boolean }) =>
  isArchived ? `${name} (archived)` : name;

export const frequencyLabel = (frequency: Frequency) => (frequency === 'workday' ? 'every work day' : frequency);

/** The dates that a filter covers. */
export function periodLabel({ from, to }: TransactionFilter): string {
  if (from && to) return `${from} to ${to}`;
  if (from) return `from ${from}`;
  return to ? `until ${to}` : 'all dates';
}

/** For actions on a list item: a message beside the form could be scrolled out of sight. */
export const alertProblem = (error: unknown) => Alert.alert('That did not work', messageOf(error));

export function confirmDelete(what: string, onConfirm: () => void, explanation = 'This cannot be undone.') {
  Alert.alert(`Delete ${what}?`, explanation, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: onConfirm },
  ]);
}

interface OptionsProps<Value> {
  options: readonly { value: Value; label: string }[];
  selected: Value;
  onSelect(value: Value): void;
}

/** A row of buttons of which one is ticked. */
export function Options<Value extends string | null | undefined>({ options, selected, onSelect }: OptionsProps<Value>) {
  return (
    <View style={styles.row}>
      {options.map(({ value, label }) => (
        <Button
          key={value ?? 'none'}
          title={value === selected ? `✓ ${label}` : label}
          onPress={() => onSelect(value)}
        />
      ))}
    </View>
  );
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

/** Heads the columns of a calendar. */
export function WeekdayNames({ firstDayOfWeek }: { firstDayOfWeek: number }) {
  return (
    <View style={styles.gridRow}>
      {[...WEEKDAYS.slice(firstDayOfWeek), ...WEEKDAYS.slice(0, firstDayOfWeek)].map((name) => (
        <Text key={name} style={styles.gridText}>
          {name}
        </Text>
      ))}
    </View>
  );
}

export const styles = StyleSheet.create({
  screen: { padding: 20, paddingBottom: 60, gap: 10 },
  heading: { fontSize: 18, fontWeight: '600', marginTop: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: { borderWidth: 1, borderColor: '#888', borderRadius: 6, padding: 10, color: '#000' },
  grow: { flex: 1 },
  problem: { color: '#b00020' },
  item: { borderTopWidth: 1, borderColor: '#ccc', paddingTop: 10, gap: 4 },
  strong: { fontWeight: '600' },
  small: { fontSize: 11 },
  placeholder: { color: '#777' },
  /** Cells of equal width: give each one `grow` or `gridText`. */
  gridRow: { flexDirection: 'row', alignItems: 'center' },
  gridText: { flex: 1, textAlign: 'center' },
  /** For a form that covers the whole screen. */
  belowStatusBar: { paddingTop: 60 },
  /** Without `gap`, which would also be added around the parts of a long list that are not drawn. */
  list: { padding: 20, paddingBottom: 60 },
  listHeader: { gap: 10 },
  listItem: { marginTop: 10 },
});
