import { useRef, useState } from 'react';
import { View } from 'react-native';

import type { CategoryLimit } from '../domain/budgets.ts';
import { formatAmount, parseAmount } from '../domain/money.ts';
import type { Category } from '../domain/types.ts';
import type { BudgetWithProgress } from '../repositories/budgets.ts';
import { useDisplay } from './display.tsx';
import { Button, Text, TextInput } from './elements.tsx';

interface Props {
  budget: BudgetWithProgress;
  categories: Category[];
  onSave(limits: CategoryLimit[]): Promise<void>;
  onCancel(): void;
}

/** What is typed so far, or null while something in it cannot be read. */
function readLimits(texts: Record<string, string>, currencyCode: string): CategoryLimit[] | null {
  try {
    return Object.entries(texts)
      .filter(([, text]) => text.trim() !== '')
      .map(([categoryId, text]) => ({ categoryId, limitMinor: parseAmount(text, currencyCode) }));
  } catch {
    return null;
  }
}

export function BudgetAllocation({ budget, categories, onSave, onCancel }: Props) {
  const { t, money, messageOf, labelOf, styles } = useDisplay();
  const { currencyCode, limitMinor } = budget;
  const [texts, setTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      budget.categories.map((category) => [category.categoryId, formatAmount(category.limitMinor, currencyCode)]),
    ),
  );
  const [problem, setProblem] = useState('');
  const saving = useRef(false);

  // An archived category may keep the limit it already has.
  const options = categories.filter(
    ({ id, type, isArchived }) =>
      type === 'expense' && (!isArchived || budget.categories.some(({ categoryId }) => categoryId === id)),
  );
  const unallocated = readLimits(texts, currencyCode)?.reduce((left, limit) => left - limit.limitMinor, limitMinor);

  async function save() {
    if (saving.current) return;
    saving.current = true;
    setProblem('');
    try {
      const limits: CategoryLimit[] = [];
      for (const { id, name } of options) {
        const text = texts[id]?.trim() ?? '';
        if (text === '') continue;
        try {
          limits.push({ categoryId: id, limitMinor: parseAmount(text, currencyCode) });
        } catch (error) {
          throw new Error(`${name}: ${messageOf(error)}`, { cause: error });
        }
      }
      await onSave(limits);
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      saving.current = false;
    }
  }

  return (
    <>
      <Text style={styles.heading}>{t('Allocate categories')}</Text>
      <Text>
        {t('Overall limit: {amount} {currency}. Leave a category blank for no limit.', {
          amount: money(limitMinor, currencyCode),
          currency: currencyCode,
        })}
      </Text>
      {options.map((category) => (
        <View key={category.id}>
          <Text>{labelOf(category)}</Text>
          <TextInput
            style={styles.input}
            accessibilityLabel={t('Limit for {name}', { name: category.name })}
            placeholder={t('No limit')}
            keyboardType="numbers-and-punctuation"
            value={texts[category.id] ?? ''}
            onChangeText={(text) => setTexts((current) => ({ ...current, [category.id]: text }))}
          />
        </View>
      ))}
      {unallocated !== undefined && Number.isSafeInteger(unallocated) ? (
        <Text style={unallocated < 0 ? styles.problem : undefined}>
          {t(unallocated < 0 ? 'Over the overall limit by: {amount}' : 'Left to allocate: {amount}', {
            amount: money(Math.abs(unallocated), currencyCode),
          })}
        </Text>
      ) : null}
      {problem ? (
        <Text style={styles.problem} accessibilityRole="alert">
          {problem}
        </Text>
      ) : null}
      <Button title={t('Save limits')} onPress={() => void save()} />
      <Button title={t('Cancel')} onPress={onCancel} />
    </>
  );
}
