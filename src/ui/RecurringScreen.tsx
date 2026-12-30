import { useEffect, useRef, useState } from 'react';
import { Button, ScrollView, Text, TextInput, View } from 'react-native';

import { toIsoDate } from '../domain/date.ts';
import { formatAmount } from '../domain/money.ts';
import { FREQUENCIES, type Account, type Category, type Frequency } from '../domain/types.ts';
import { createAccountsRepository } from '../repositories/accounts.ts';
import { createCategoriesRepository } from '../repositories/categories.ts';
import { createRecurringRepository, type RecurringWithNext } from '../repositories/recurring.ts';
import { createSettingsRepository } from '../repositories/settings.ts';
import { alertProblem, confirmDelete, messageOf, Options, styles, type ScreenProps } from './shared.tsx';
import { emptyFields, readFields, TransactionFields } from './TransactionFields.tsx';

export function RecurringScreen({ db, revision }: ScreenProps) {
  const [repository] = useState(() => createRecurringRepository(db));
  const [items, setItems] = useState<RecurringWithNext[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [fields, setFields] = useState(() => emptyFields(''));
  const [frequency, setFrequency] = useState<Frequency>('monthly');
  const [endDate, setEndDate] = useState('');
  const [message, setMessage] = useState('');
  const saving = useRef(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      repository.list(),
      createCategoriesRepository(db).list(),
      createAccountsRepository(db).list(),
      createSettingsRepository(db).get(),
    ]).then(
      ([list, allCategories, allAccounts, settings]) => {
        if (!active) return;
        setItems(list);
        setCategories(allCategories);
        setAccounts(allAccounts);
        setFields((current) => ({
          ...current,
          currencyCode: current.currencyCode || (settings.preferredCurrencyCode ?? ''),
        }));
      },
      (error: unknown) => {
        if (active) setMessage(messageOf(error));
      },
    );
    return () => {
      active = false;
    };
  }, [db, repository, revision]);

  async function save() {
    if (saving.current) return; // A double tap must not save twice.
    saving.current = true;
    try {
      const input = readFields(fields);
      await repository.create({
        ...input,
        frequency,
        startDate: fields.date.trim() || toIsoDate(new Date()),
        endDate: endDate.trim() || null,
      });
      setFields(emptyFields(input.currencyCode));
      setEndDate('');
      setMessage('Saved');
      try {
        const added = await repository.addDue();
        if (added > 0) setMessage(`Saved. Transactions added: ${added}`);
        setItems(await repository.list());
      } catch {
        // Say that it was saved, so that the user does not enter it a second time.
        setMessage('Saved, but due transactions could not be added yet. Reopen the app to try again.');
      }
    } catch (error) {
      setMessage(messageOf(error));
    } finally {
      saving.current = false;
    }
  }

  async function stop(id: string) {
    try {
      await repository.delete(id);
      setItems(await repository.list());
    } catch (error) {
      alertProblem(error);
    }
  }

  const nameOf = (id: string) => categories.find((category) => category.id === id)?.name;

  return (
    <ScrollView
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <Text style={styles.heading}>New recurring transaction</Text>
      <TransactionFields
        values={fields}
        datePlaceholder="First date (YYYY-MM-DD), blank for today"
        categories={categories}
        accounts={accounts}
        onChange={(changed) => setFields((current) => ({ ...current, ...changed }))}
      />
      <Options
        options={FREQUENCIES.map((value) => ({ value, label: value }))}
        selected={frequency}
        onSelect={(value) => setFrequency(value)}
      />
      <TextInput
        style={styles.input}
        accessibilityLabel="Last date"
        placeholder="Last date (YYYY-MM-DD), blank to keep going"
        keyboardType="numbers-and-punctuation"
        value={endDate}
        onChangeText={setEndDate}
      />
      {message ? <Text accessibilityRole="alert">{message}</Text> : null}
      <Button title="Add recurring transaction" onPress={() => void save()} />

      {items.map((item) => (
        <View key={item.id} style={styles.item}>
          <Text>
            {nameOf(item.categoryId)} · {item.frequency}
          </Text>
          <Text>
            {item.type === 'income' ? '+' : '-'}
            {formatAmount(item.amountMinor, item.currencyCode)} {item.currencyCode}
          </Text>
          {item.note ? <Text>{item.note}</Text> : null}
          <Text>{item.nextDate ? `Next: ${item.nextDate}` : 'Finished'}</Text>
          <View style={styles.row}>
            <Button
              title="Delete"
              color="#b00020"
              onPress={() =>
                confirmDelete(
                  'recurring transaction',
                  () => void stop(item.id),
                  'No more will be added. Transactions it already added stay.',
                )
              }
            />
          </View>
        </View>
      ))}
    </ScrollView>
  );
}
