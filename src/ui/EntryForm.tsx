import { useRef, useState } from 'react';
import { ScrollView } from 'react-native';

import type { Database } from '../db/database.ts';
import { toIsoDate } from '../domain/date.ts';
import { formatAmount } from '../domain/money.ts';
import { FREQUENCIES, type Account, type Category, type Frequency, type Transaction } from '../domain/types.ts';
import { refreshReminders } from '../reminders/reminders.ts';
import { createRecurringRepository } from '../repositories/recurring.ts';
import { createSettingsRepository } from '../repositories/settings.ts';
import { createTransactionsRepository } from '../repositories/transactions.ts';
import { useDisplay } from './display.tsx';
import { Button, Text } from './elements.tsx';
import { Options } from './shared.tsx';
import { applyChange, emptyFields, readFields, TransactionFields, type FieldValues } from './TransactionFields.tsx';

interface Props {
  db: Database;
  /** The transaction to edit, or null to enter a new one. */
  editing: Transaction | null;
  categories: Category[];
  accounts: Account[];
  preferredCurrency: string;
  firstDayOfWeek: number;
  /** `newCurrency` is the currency of a new entry, to offer again next time. */
  onSaved(message: string, newCurrency?: string): void;
  onCancel(): void;
}

const fieldsOf = (transaction: Transaction): FieldValues => ({
  amount: formatAmount(transaction.amountMinor, transaction.currencyCode),
  type: transaction.type,
  currencyCode: transaction.currencyCode,
  date: transaction.transactionDate,
  categoryId: transaction.categoryId,
  accountId: transaction.accountId,
  note: transaction.note ?? '',
});

export function EntryForm({
  db,
  editing,
  categories,
  accounts,
  preferredCurrency,
  firstDayOfWeek,
  onSaved,
  onCancel,
}: Props) {
  const { t, messageOf, frequencyLabel, styles, colors } = useDisplay();
  const [form, setForm] = useState(() => (editing ? fieldsOf(editing) : emptyFields(preferredCurrency)));
  /** Null for a single transaction. */
  const [frequency, setFrequency] = useState<Frequency | null>(null);
  const [problem, setProblem] = useState('');
  const saving = useRef(false);

  /** Returns what to tell the user. */
  async function store(): Promise<string> {
    const fields = readFields(form);
    const date = form.date.trim() || (editing ? '' : toIsoDate(new Date()));
    if (editing) {
      await createTransactionsRepository(db).update(editing.id, { ...fields, transactionDate: date });
      return t('Saved');
    }
    if (frequency === null) {
      await createTransactionsRepository(db).create({ ...fields, transactionDate: date });
      return t('Saved');
    }
    // The schedule adds the first transaction itself. Creating one here as well would count it twice.
    const { recurring, added } = await createRecurringRepository(db).start({
      ...fields,
      frequency,
      startDate: date,
      endDate: null,
    });
    refreshReminders(db);
    return t('Saved. Transactions added: {count}. Next: {date}. Change or stop it under Recurring.', {
      count: added,
      date: recurring.nextDate ?? '–',
    });
  }

  async function save() {
    if (saving.current) return; // A double tap must not save twice.
    saving.current = true;
    try {
      let message = await store();
      // Only a new entry changes the default; correcting an old one in another currency must not.
      const newCurrency = editing ? undefined : readFields(form).currencyCode;
      try {
        if (newCurrency) await createSettingsRepository(db).setPreferredCurrency(newCurrency);
      } catch {
        // Say that it was saved, so that the user does not enter it a second time.
        message += `\n${t('The default currency could not be updated.')}`;
      }
      onSaved(message, newCurrency);
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      saving.current = false;
    }
  }

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[styles.screen, styles.belowStatusBar]}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <Text style={styles.heading}>{t(editing ? 'Edit transaction' : 'New transaction')}</Text>
      <TransactionFields
        values={form}
        datePlaceholder={editing ? 'Date (YYYY-MM-DD)' : 'Date, blank for today'}
        categories={categories}
        accounts={accounts}
        editing={editing}
        firstDayOfWeek={firstDayOfWeek}
        startWithKeypad={!editing}
        onChange={(change) => setForm((current) => applyChange(current, change))}
      />
      {editing ? null : (
        <>
          <Text style={styles.strong}>{t('Repeat')}</Text>
          <Options
            options={[
              { value: null, label: t('does not repeat') },
              ...FREQUENCIES.map((value) => ({ value, label: frequencyLabel(value) })),
            ]}
            selected={frequency}
            onSelect={(value) => setFrequency(value)}
          />
          {frequency ? (
            <Text>
              {t('Starts on the date above. With an earlier date, all those due since then are added too.')}
            </Text>
          ) : null}
        </>
      )}
      {problem ? (
        <Text style={styles.problem} accessibilityRole="alert">
          {problem}
        </Text>
      ) : null}
      <Button title={t(editing ? 'Save changes' : 'Save')} onPress={() => void save()} />
      <Button title={t('Cancel')} onPress={onCancel} />
    </ScrollView>
  );
}
