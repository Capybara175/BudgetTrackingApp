import { useRef, useState } from 'react';
import { Button, Text, TextInput, View } from 'react-native';

import { limitsToCopy, type CategoryLimit } from '../domain/budgets.ts';
import { isSupportedCurrency } from '../domain/currency.ts';
import { toIsoDate } from '../domain/date.ts';
import { ValidationError } from '../domain/errors.ts';
import { formatAmount, parseAmount } from '../domain/money.ts';
import { periodContaining, type PeriodKind, type PeriodRules } from '../domain/period.ts';
import type { BudgetInput, BudgetWithProgress } from '../repositories/budgets.ts';
import { messageOf, styles } from './shared.tsx';

interface Props {
  budgets: BudgetWithProgress[];
  preferredCurrency: string;
  periodRules: PeriodRules;
  /** The budget being edited, or null for a new one. */
  editing: BudgetWithProgress | null;
  onSave(input: BudgetInput, categories: CategoryLimit[]): Promise<void>;
  onCancel(): void;
}

const PERIODS: [title: string, kind: PeriodKind, offset: number][] = [
  ['This week', 'week', 0],
  ['This month', 'month', 0],
  ['Next month', 'month', 1],
  ['This quarter', 'quarter', 0],
  ['This year', 'year', 0],
];

export function BudgetForm({ budgets, preferredCurrency, periodRules, editing, onSave, onCancel }: Props) {
  const [values, setValues] = useState(() => {
    const month = periodContaining(toIsoDate(new Date()), 'month', periodRules);
    return {
      startDate: editing?.startDate ?? month.from,
      endDate: editing?.endDate ?? month.to,
      currencyCode: editing?.currencyCode ?? preferredCurrency,
      limit: editing ? formatAmount(editing.limitMinor, editing.currencyCode) : '',
    };
  });
  /** Kept as they were when copied, so that they always come from the same budget as the overall limit. */
  const [copied, setCopied] = useState<{ currencyCode: string; categories: CategoryLimit[] } | null>(null);
  const [problem, setProblem] = useState('');
  const saving = useRef(false);

  const change = (fields: Partial<typeof values>) => setValues((current) => ({ ...current, ...fields }));
  const currencyCode = values.currencyCode.trim().toUpperCase();
  const startDate = values.startDate.trim();
  const endDate = values.endDate.trim();
  const previous = editing ? null : limitsToCopy(budgets, currencyCode, { startDate, endDate });
  // The same number is a different amount in another currency.
  const copiedLimits = copied?.currencyCode === currencyCode ? copied.categories : [];

  async function save() {
    if (saving.current) return; // A double tap must not save twice.
    saving.current = true;
    setProblem('');
    try {
      if (!isSupportedCurrency(currencyCode)) {
        throw new ValidationError([{ field: 'currencyCode', message: 'Enter a supported currency code, such as PHP' }]);
      }
      const limitMinor = parseAmount(values.limit, currencyCode);
      await onSave({ startDate, endDate, currencyCode, limitMinor }, copiedLimits);
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      saving.current = false;
    }
  }

  return (
    <>
      <Text style={styles.heading}>{editing ? 'Edit budget' : 'New budget'}</Text>
      <View style={styles.row}>
        {PERIODS.map(([title, kind, offset]) => (
          <Button
            key={title}
            title={title}
            onPress={() => {
              const { from, to } = periodContaining(toIsoDate(new Date()), kind, periodRules, offset);
              change({ startDate: from, endDate: to });
            }}
          />
        ))}
      </View>
      <View style={styles.row}>
        <TextInput
          style={[styles.input, styles.grow]}
          accessibilityLabel="First day"
          placeholder="From (YYYY-MM-DD)"
          keyboardType="numbers-and-punctuation"
          value={values.startDate}
          onChangeText={(text) => change({ startDate: text })}
        />
        <TextInput
          style={[styles.input, styles.grow]}
          accessibilityLabel="Last day"
          placeholder="To (YYYY-MM-DD)"
          keyboardType="numbers-and-punctuation"
          value={values.endDate}
          onChangeText={(text) => change({ endDate: text })}
        />
      </View>
      {editing ? (
        <Text>Currency: {editing.currencyCode}</Text>
      ) : (
        <TextInput
          style={styles.input}
          accessibilityLabel="Currency code"
          placeholder="Currency code, such as PHP"
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={3}
          value={values.currencyCode}
          onChangeText={(text) => change({ currencyCode: text })}
        />
      )}
      <TextInput
        style={styles.input}
        accessibilityLabel="Overall limit"
        placeholder="Overall limit, such as 20000"
        keyboardType="numbers-and-punctuation"
        value={values.limit}
        onChangeText={(limit) => change({ limit })}
      />
      {previous ? (
        <Button
          title={`Copy budget ${previous.startDate} to ${previous.endDate}`}
          onPress={() => {
            change({ limit: formatAmount(previous.limitMinor, currencyCode) });
            setCopied({ currencyCode, categories: previous.categories });
          }}
        />
      ) : null}
      {copiedLimits.length > 0 ? (
        <View style={styles.row}>
          <Text>Category limits to copy: {copiedLimits.length}</Text>
          <Button title="Do not copy them" onPress={() => setCopied(null)} />
        </View>
      ) : null}
      {problem ? (
        <Text style={styles.problem} accessibilityRole="alert">
          {problem}
        </Text>
      ) : null}
      <Button title={editing ? 'Save budget' : 'Add budget'} onPress={() => void save()} />
      <Button title="Cancel" onPress={onCancel} />
    </>
  );
}
