import { useEffect, useRef, useState } from 'react';
import { Button, ScrollView, Text, TextInput, View, type ScrollViewInstance } from 'react-native';

import type { Database } from '../db/database.ts';
import { isSupportedCurrency } from '../domain/currency.ts';
import { toIsoDate } from '../domain/date.ts';
import { ValidationError } from '../domain/errors.ts';
import { formatAmount, parseAmount } from '../domain/money.ts';
import type { TransactionFilter } from '../domain/transaction-filter.ts';
import type { Account, Category, Transaction, TransactionType } from '../domain/types.ts';
import { createAccountsRepository } from '../repositories/accounts.ts';
import { createCategoriesRepository } from '../repositories/categories.ts';
import { createReportsRepository, type CategorySpending, type CurrencyTotals } from '../repositories/reports.ts';
import { createSettingsRepository } from '../repositories/settings.ts';
import { createTransactionsRepository } from '../repositories/transactions.ts';
import { alertProblem, confirmDelete, labelOf, messageOf, Options, styles } from './shared.tsx';
import { TotalsSummary } from './TotalsSummary.tsx';
import { TransactionFilters } from './TransactionFilters.tsx';

const emptyForm = (currencyCode: string) => ({
  amount: '',
  type: 'expense' as TransactionType,
  currencyCode,
  /** Blank means today, worked out on saving: the app can stay open past midnight. */
  date: '',
  categoryId: '',
  accountId: null as string | null,
  note: '',
});

interface Results {
  transactions: Transaction[];
  /** Null when they could not be worked out; `problem` then says why. */
  summary: { totals: CurrencyTotals[]; spending: CategorySpending[] } | null;
  problem: string;
}

/** Deliberately plain: just enough interface to exercise the data layer. */
export function TransactionsScreen({ db }: { db: Database }) {
  const [repositories] = useState(() => ({
    transactions: createTransactionsRepository(db),
    accounts: createAccountsRepository(db),
    categories: createCategoriesRepository(db),
    reports: createReportsRepository(db),
    settings: createSettingsRepository(db),
  }));
  const [filter, setFilter] = useState<TransactionFilter>({});
  /** Increased after every write, so that the results are read again. */
  const [revision, setRevision] = useState(0);
  const [results, setResults] = useState<Results>({ transactions: [], summary: null, problem: '' });
  const [categories, setCategories] = useState<Category[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [form, setForm] = useState(() => emptyForm(''));
  const [preferredCurrency, setPreferredCurrency] = useState('');
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [problem, setProblem] = useState('');
  const saving = useRef(false);
  const scroll = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    let active = true; // Ignore an answer that arrives after the filter has changed again.
    Promise.allSettled([
      repositories.transactions.list(filter),
      Promise.all([repositories.reports.totals(filter), repositories.reports.spendingByCategory(filter)]),
    ]).then(([list, reports]) => {
      if (!active) return;
      const failure = [list, reports].find((result) => result.status === 'rejected');
      // On failure show the reason, never results that belong to a previous filter.
      setResults({
        transactions: list.status === 'fulfilled' ? list.value : [],
        summary: reports.status === 'fulfilled' ? { totals: reports.value[0], spending: reports.value[1] } : null,
        problem: failure ? messageOf(failure.reason) : '',
      });
    });
    return () => {
      active = false;
    };
  }, [repositories, filter, revision]);

  useEffect(() => {
    let active = true;
    Promise.all([
      repositories.categories.list(),
      repositories.accounts.list(),
      repositories.settings.get(),
    ]).then(
      ([allCategories, allAccounts, settings]) => {
        if (!active) return;
        setCategories(allCategories);
        setAccounts(allAccounts);
        const preferred = settings.preferredCurrencyCode ?? '';
        setPreferredCurrency(preferred);
        setForm((current) => ({ ...current, currencyCode: current.currencyCode || preferred }));
      },
      (error: unknown) => {
        if (active) setProblem(messageOf(error));
      },
    );
    return () => {
      active = false;
    };
  }, [repositories]);

  const change = (fields: Partial<typeof form>) => setForm((current) => ({ ...current, ...fields }));

  function startEditing(transaction: Transaction) {
    setProblem('');
    setEditing(transaction);
    setForm({
      amount: formatAmount(transaction.amountMinor, transaction.currencyCode),
      type: transaction.type,
      currencyCode: transaction.currencyCode,
      date: transaction.transactionDate,
      categoryId: transaction.categoryId,
      accountId: transaction.accountId,
      note: transaction.note ?? '',
    });
    scroll.current?.scrollTo({ y: 0 });
  }

  function stopEditing() {
    setProblem('');
    setEditing(null);
    setForm(emptyForm(preferredCurrency));
  }

  async function save() {
    if (saving.current) return; // A double tap must not save twice.
    saving.current = true;
    try {
      const currencyCode = form.currencyCode.trim().toUpperCase();
      if (!isSupportedCurrency(currencyCode)) {
        throw new ValidationError([{ field: 'currencyCode', message: 'Enter a supported currency code, such as PHP' }]);
      }
      const input = {
        amountMinor: parseAmount(form.amount, currencyCode),
        type: form.type,
        currencyCode,
        transactionDate: form.date.trim() || (editing ? '' : toIsoDate(new Date())),
        categoryId: form.categoryId,
        accountId: form.accountId,
        note: form.note,
      };
      if (editing) await repositories.transactions.update(editing.id, input);
      else await repositories.transactions.create(input);
      setRevision((current) => current + 1);
      setProblem('');
      setEditing(null);
      // Only a new entry changes the default; correcting an old one in another currency must not.
      const preferred = editing ? preferredCurrency : currencyCode;
      setPreferredCurrency(preferred);
      setForm(emptyForm(preferred));
      try {
        if (!editing) await repositories.settings.setPreferredCurrency(currencyCode);
      } catch {
        // Say that it was saved, so that the user does not enter it a second time.
        setProblem('Saved, but the default currency could not be updated.');
      }
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      saving.current = false;
    }
  }

  async function remove(transaction: Transaction) {
    try {
      await repositories.transactions.delete(transaction.id);
      setRevision((current) => current + 1);
      if (editing?.id === transaction.id) stopEditing();
    } catch (error) {
      alertProblem(error);
    }
  }

  // An archived item is only offered while editing a transaction that already uses it.
  const categoryOptions = categories.filter(
    ({ id, type, isArchived }) => type === form.type && (!isArchived || id === editing?.categoryId),
  );
  const accountOptions = accounts.filter(({ id, isArchived }) => !isArchived || id === editing?.accountId);

  function selectAccount(accountId: string | null) {
    const account = accounts.find(({ id }) => id === accountId);
    // A transaction must use its account's currency.
    change({ accountId, ...(account && { currencyCode: account.currencyCode }) });
  }

  const nameOf = (items: (Category | Account)[], id: string | null) => {
    const item = items.find((candidate) => candidate.id === id);
    return item && labelOf(item);
  };

  return (
    <ScrollView
      ref={scroll}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <Text style={styles.heading}>{editing ? 'Edit transaction' : 'New transaction'}</Text>
      <Options
        options={[
          { value: 'expense', label: 'expense' },
          { value: 'income', label: 'income' },
        ]}
        selected={form.type}
        onSelect={(type) => change({ type, categoryId: form.type === type ? form.categoryId : '' })}
      />
      <TextInput
        style={styles.input}
        accessibilityLabel="Amount"
        placeholder="Amount, such as 120.50"
        keyboardType="numbers-and-punctuation"
        value={form.amount}
        onChangeText={(amount) => change({ amount })}
      />
      <TextInput
        style={styles.input}
        accessibilityLabel="Currency code"
        placeholder="Currency code, such as PHP"
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={3}
        value={form.currencyCode}
        onChangeText={(currencyCode) => change({ currencyCode })}
      />
      <TextInput
        style={styles.input}
        accessibilityLabel="Date"
        placeholder={editing ? 'Date (YYYY-MM-DD)' : 'Date (YYYY-MM-DD), blank for today'}
        keyboardType="numbers-and-punctuation"
        value={form.date}
        onChangeText={(date) => change({ date })}
      />
      <Options
        options={categoryOptions.map((category) => ({ value: category.id, label: labelOf(category) }))}
        selected={form.categoryId}
        onSelect={(categoryId) => change({ categoryId })}
      />
      {accountOptions.length > 0 ? (
        <Options
          options={[
            { value: null, label: 'no account' },
            ...accountOptions.map((account) => ({ value: account.id, label: labelOf(account) })),
          ]}
          selected={form.accountId}
          onSelect={selectAccount}
        />
      ) : null}
      <TextInput
        style={styles.input}
        accessibilityLabel="Note"
        placeholder="Note (optional)"
        value={form.note}
        onChangeText={(note) => change({ note })}
      />
      {problem ? (
        <Text style={styles.problem} accessibilityRole="alert">
          {problem}
        </Text>
      ) : null}
      <Button title={editing ? 'Save changes' : 'Add transaction'} onPress={() => void save()} />
      {editing ? <Button title="Cancel" onPress={stopEditing} /> : null}

      <TransactionFilters filter={filter} categories={categories} accounts={accounts} onChange={setFilter} />
      {results.problem ? (
        <Text style={styles.problem} accessibilityRole="alert">
          {results.problem}
        </Text>
      ) : null}
      {results.summary ? <TotalsSummary {...results.summary} /> : null}

      <Text style={styles.heading}>Transactions ({results.transactions.length})</Text>
      {results.transactions.map((transaction) => (
        <View key={transaction.id} style={styles.item}>
          <Text>
            {transaction.transactionDate} · {nameOf(categories, transaction.categoryId)}
            {transaction.accountId ? ` · ${nameOf(accounts, transaction.accountId)}` : ''}
          </Text>
          <Text>
            {transaction.type === 'income' ? '+' : '-'}
            {formatAmount(transaction.amountMinor, transaction.currencyCode)} {transaction.currencyCode}
          </Text>
          {transaction.note ? <Text>{transaction.note}</Text> : null}
          <View style={styles.row}>
            <Button title="Edit" onPress={() => startEditing(transaction)} />
            <Button
              title="Delete"
              color="#b00020"
              onPress={() => confirmDelete('transaction', () => void remove(transaction))}
            />
          </View>
        </View>
      ))}
    </ScrollView>
  );
}
