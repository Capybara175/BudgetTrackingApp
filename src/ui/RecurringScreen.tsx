import { useEffect, useRef, useState } from 'react';
import { ScrollView, View, type ScrollViewInstance } from 'react-native';

import { toIsoDate } from '../domain/date.ts';
import { formatAmount } from '../domain/money.ts';
import { editedNextDate } from '../domain/recurrence.ts';
import { FREQUENCIES, type Account, type Category, type Frequency } from '../domain/types.ts';
import { refreshReminders } from '../reminders/reminders.ts';
import { createAccountsRepository } from '../repositories/accounts.ts';
import { createCategoriesRepository } from '../repositories/categories.ts';
import { createRecurringRepository, type RecurringWithNext } from '../repositories/recurring.ts';
import { createSettingsRepository } from '../repositories/settings.ts';
import { useDisplay } from './display.tsx';
import { Button, Text, TextInput } from './elements.tsx';
import { Options, type ScreenProps } from './shared.tsx';
import { applyChange, emptyFields, readFields, TransactionFields } from './TransactionFields.tsx';

export function RecurringScreen({ db, revision }: ScreenProps) {
  const { t, money, messageOf, frequencyLabel, alertProblem, confirmDelete, styles } = useDisplay();
  const [repository] = useState(() => createRecurringRepository(db));
  const [items, setItems] = useState<RecurringWithNext[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [fields, setFields] = useState(() => emptyFields(''));
  const [frequency, setFrequency] = useState<Frequency>('monthly');
  const [endDate, setEndDate] = useState('');
  const [editing, setEditing] = useState<RecurringWithNext | null>(null);
  const [preferredCurrency, setPreferredCurrency] = useState('');
  const [firstDayOfWeek, setFirstDayOfWeek] = useState(1);
  const [message, setMessage] = useState('');
  const saving = useRef(false);
  const scroll = useRef<ScrollViewInstance>(null);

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
        setFirstDayOfWeek(settings.firstDayOfWeek);
        const preferred = settings.preferredCurrencyCode ?? '';
        setPreferredCurrency(preferred);
        setFields((current) => ({ ...current, currencyCode: current.currencyCode || preferred }));
      },
      (error: unknown) => {
        if (active) setMessage(messageOf(error));
      },
    );
    return () => {
      active = false;
    };
  }, [db, repository, revision, messageOf]);

  function startEditing(item: RecurringWithNext) {
    setMessage('');
    setEditing(item);
    setFields({
      amount: formatAmount(item.amountMinor, item.currencyCode),
      type: item.type,
      currencyCode: item.currencyCode,
      date: item.nextDate ?? '',
      categoryId: item.categoryId,
      accountId: item.accountId,
      note: item.note ?? '',
    });
    setFrequency(item.frequency);
    setEndDate(item.endDate ?? '');
    scroll.current?.scrollTo({ y: 0 });
  }

  function reset(currencyCode: string) {
    setEditing(null);
    setFields(emptyFields(currencyCode));
    setFrequency('monthly');
    setEndDate('');
  }

  async function saveChanges(item: RecurringWithNext) {
    const nextDate = editedNextDate(fields.date, item, frequency);
    await repository.update(item.id, { ...readFields(fields), frequency, nextDate, endDate: endDate.trim() || null });
    refreshReminders(db);
    reset(preferredCurrency);
    setMessage(t('Saved'));
    try {
      setItems(await repository.list());
    } catch {
      setMessage(t('Saved, but the list could not be updated. Reopen this screen.'));
    }
  }

  async function save() {
    if (saving.current) return; // A double tap must not save twice.
    saving.current = true;
    try {
      if (editing) {
        await saveChanges(editing);
        return;
      }
      const input = readFields(fields);
      await repository.create({
        ...input,
        frequency,
        startDate: fields.date.trim() || toIsoDate(new Date()),
        endDate: endDate.trim() || null,
      });
      refreshReminders(db);
      reset(input.currencyCode);
      setMessage(t('Saved'));
      try {
        const added = await repository.addDue();
        if (added > 0) setMessage(t('Saved. Transactions added: {count}', { count: added }));
        setItems(await repository.list());
      } catch {
        // Say that it was saved, so that the user does not enter it a second time.
        setMessage(t('Saved, but due transactions could not be added yet. Reopen the app to try again.'));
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
      refreshReminders(db);
      if (editing?.id === id) {
        setMessage('');
        reset(preferredCurrency);
      }
      setItems(await repository.list());
    } catch (error) {
      alertProblem(error);
    }
  }

  const nameOf = (id: string) => categories.find((category) => category.id === id)?.name;

  return (
    <ScrollView
      ref={scroll}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <Text style={styles.heading}>{t(editing ? 'Edit recurring transaction' : 'New recurring transaction')}</Text>
      {editing ? (
        <Text>
          {t('Changes apply to what is added from now on. Transactions it already added stay as they are.')}
        </Text>
      ) : null}
      <TransactionFields
        values={fields}
        datePlaceholder={
          t(editing ? 'Next date (YYYY-MM-DD), blank to keep the pattern' : 'First date (YYYY-MM-DD), blank for today')
        }
        categories={categories}
        accounts={accounts}
        editing={editing}
        firstDayOfWeek={firstDayOfWeek}
        onChange={(change) => setFields((current) => applyChange(current, change))}
      />
      <Options
        options={FREQUENCIES.map((value) => ({ value, label: frequencyLabel(value) }))}
        selected={frequency}
        onSelect={(value) => setFrequency(value)}
      />
      <TextInput
        style={styles.input}
        accessibilityLabel={t('Last date')}
        placeholder={t('Last date (YYYY-MM-DD), blank to keep going')}
        keyboardType="numbers-and-punctuation"
        value={endDate}
        onChangeText={setEndDate}
      />
      {message ? <Text accessibilityRole="alert">{message}</Text> : null}
      <Button title={t(editing ? 'Save changes' : 'Add recurring transaction')} onPress={() => void save()} />
      {editing ? (
        <Button
          title={t('Cancel')}
          onPress={() => {
            setMessage('');
            reset(preferredCurrency);
          }}
        />
      ) : null}

      {items.map((item) => (
        <View key={item.id} style={styles.item}>
          <Text>
            {nameOf(item.categoryId)} · {frequencyLabel(item.frequency)}
          </Text>
          <Text>
            {item.type === 'income' ? '+' : '-'}
            {money(item.amountMinor, item.currencyCode)} {item.currencyCode}
          </Text>
          {item.note ? <Text>{item.note}</Text> : null}
          <Text>
            {!item.nextDate
              ? t('Finished')
              : item.endDate
                ? t('Next: {date} · until {end}', { date: item.nextDate, end: item.endDate })
                : t('Next: {date}', { date: item.nextDate })}
          </Text>
          <View style={styles.row}>
            <Button title={t('Edit')} onPress={() => startEditing(item)} />
            <Button
              title={t('Delete')}
              isDanger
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
