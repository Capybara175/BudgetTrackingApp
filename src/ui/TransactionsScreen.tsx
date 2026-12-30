import { useEffect, useRef, useState } from 'react';
import { Button, ScrollView, Text, View, type ScrollViewInstance } from 'react-native';

import { toIsoDate } from '../domain/date.ts';
import { formatAmount } from '../domain/money.ts';
import type { PeriodRules } from '../domain/period.ts';
import type { TransactionFilter } from '../domain/transaction-filter.ts';
import type { Account, Category, Transaction } from '../domain/types.ts';
import { createAccountsRepository } from '../repositories/accounts.ts';
import { createCategoriesRepository } from '../repositories/categories.ts';
import { createReportsRepository, type CategorySpending, type CurrencyTotals } from '../repositories/reports.ts';
import { createSettingsRepository } from '../repositories/settings.ts';
import { createTransactionsRepository } from '../repositories/transactions.ts';
import { alertProblem, confirmDelete, labelOf, messageOf, styles, type ScreenProps } from './shared.tsx';
import { TotalsSummary } from './TotalsSummary.tsx';
import { emptyFields, readFields, TransactionFields } from './TransactionFields.tsx';
import { TransactionFilters } from './TransactionFilters.tsx';

interface Results {
  transactions: Transaction[];
  /** Null when they could not be worked out; `problem` then says why. */
  summary: { totals: CurrencyTotals[]; spending: CategorySpending[] } | null;
  problem: string;
}

/** Deliberately plain: just enough interface to exercise the data layer. */
export function TransactionsScreen({ db, revision }: ScreenProps) {
  const [repositories] = useState(() => ({
    transactions: createTransactionsRepository(db),
    accounts: createAccountsRepository(db),
    categories: createCategoriesRepository(db),
    reports: createReportsRepository(db),
    settings: createSettingsRepository(db),
  }));
  const [filter, setFilter] = useState<TransactionFilter>({});
  /** Increased after every write, so that the results are read again. */
  const [writes, setWrites] = useState(0);
  const [results, setResults] = useState<Results>({ transactions: [], summary: null, problem: '' });
  const [categories, setCategories] = useState<Category[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [currencies, setCurrencies] = useState<string[]>([]);
  const [periodRules, setPeriodRules] = useState<PeriodRules | null>(null);
  const [form, setForm] = useState(() => emptyFields(''));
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
  }, [repositories, filter, revision, writes]);

  useEffect(() => {
    let active = true;
    repositories.reports.currencies().then(
      (codes) => {
        if (active) setCurrencies(codes);
      },
      (error: unknown) => {
        if (active) setProblem(messageOf(error));
      },
    );
    return () => {
      active = false;
    };
  }, [repositories, revision, writes]);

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
        setPeriodRules(settings);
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
    setForm(emptyFields(preferredCurrency));
  }

  async function save() {
    if (saving.current) return; // A double tap must not save twice.
    saving.current = true;
    try {
      const input = {
        ...readFields(form),
        transactionDate: form.date.trim() || (editing ? '' : toIsoDate(new Date())),
      };
      if (editing) await repositories.transactions.update(editing.id, input);
      else await repositories.transactions.create(input);
      setWrites((current) => current + 1);
      setProblem('');
      setEditing(null);
      // Only a new entry changes the default; correcting an old one in another currency must not.
      const preferred = editing ? preferredCurrency : input.currencyCode;
      setPreferredCurrency(preferred);
      setForm(emptyFields(preferred));
      try {
        if (!editing) await repositories.settings.setPreferredCurrency(input.currencyCode);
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
      setWrites((current) => current + 1);
      if (editing?.id === transaction.id) stopEditing();
    } catch (error) {
      alertProblem(error);
    }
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
      <TransactionFields
        values={form}
        datePlaceholder={editing ? 'Date (YYYY-MM-DD)' : 'Date (YYYY-MM-DD), blank for today'}
        categories={categories}
        accounts={accounts}
        editing={editing}
        onChange={(fields) => setForm((current) => ({ ...current, ...fields }))}
      />
      {problem ? (
        <Text style={styles.problem} accessibilityRole="alert">
          {problem}
        </Text>
      ) : null}
      <Button title={editing ? 'Save changes' : 'Add transaction'} onPress={() => void save()} />
      {editing ? <Button title="Cancel" onPress={stopEditing} /> : null}

      <TransactionFilters
        filter={filter}
        categories={categories}
        accounts={accounts}
        currencies={currencies}
        periodRules={periodRules}
        onChange={setFilter}
      />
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
