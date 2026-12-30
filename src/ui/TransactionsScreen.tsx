import { useCallback, useEffect, useMemo, useState, type ComponentProps } from 'react';
import { FlatList, Modal, View } from 'react-native';

import { dayCount } from '../domain/calendar.ts';
import type { Period } from '../domain/period.ts';
import type { TransactionFilter, TransactionSort } from '../domain/transaction-filter.ts';
import type { Account, Category, Settings, Transaction } from '../domain/types.ts';
import { createAccountsRepository } from '../repositories/accounts.ts';
import { createCategoriesRepository } from '../repositories/categories.ts';
import { createReportsRepository } from '../repositories/reports.ts';
import { createSettingsRepository } from '../repositories/settings.ts';
import { createTransactionsRepository } from '../repositories/transactions.ts';
import { useDisplay } from './display.tsx';
import { Button, Text, TextInput } from './elements.tsx';
import { EntryForm } from './EntryForm.tsx';
import { Options, type ScreenProps } from './shared.tsx';
import { TotalsSummary } from './TotalsSummary.tsx';
import { TransactionFilters } from './TransactionFilters.tsx';
import { TransactionRow } from './TransactionRow.tsx';

/** How long to wait after a key before searching, so that typing stays smooth. */
const SEARCH_DELAY_MS = 250;

const SORTS = ['newest', 'oldest', 'largest', 'smallest', 'name'] as const satisfies TransactionSort[];

interface Results {
  transactions: Transaction[];
  /** Null when they could not be worked out; `problem` then says why. */
  summary: ComponentProps<typeof TotalsSummary> | null;
  problem: string;
}

interface Reference {
  categories: Category[];
  accounts: Account[];
  settings: Settings;
}

/** More daily bars than this would be too thin to see. A quarter fits. */
const MAX_BARS = 92;

/** Null without both dates, or if there are too many days. A date that is still being typed counts as none. */
function datesForBars({ from, to }: TransactionFilter): Period | null {
  return from && to && dayCount({ from, to }) <= MAX_BARS ? { from, to } : null;
}

/** Deliberately plain: just enough interface to exercise the data layer. */
export function TransactionsScreen({ db, revision }: ScreenProps) {
  const { t, messageOf, labelOf, periodLabel, alertProblem, styles, colors } = useDisplay();
  const [repositories] = useState(() => ({
    transactions: createTransactionsRepository(db),
    reports: createReportsRepository(db),
  }));
  const [filter, setFilter] = useState<TransactionFilter>({});
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<TransactionSort>('newest');
  /** Increased after every write, so that the results are read again. */
  const [writes, setWrites] = useState(0);
  const [results, setResults] = useState<Results>({ transactions: [], summary: null, problem: '' });
  const [currencies, setCurrencies] = useState<string[]>([]);
  /** Null until loaded. */
  const [reference, setReference] = useState<Reference | null>(null);
  const [preferredCurrency, setPreferredCurrency] = useState('');
  /** The open entry form, or null. */
  const [entry, setEntry] = useState<{ editing: Transaction | null } | null>(null);
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchText), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchText]);

  useEffect(() => {
    let active = true; // Ignore an answer that arrives after the filter has changed again.
    const query = { ...filter, search };
    const barDates = datesForBars(query);
    Promise.allSettled([
      repositories.transactions.list(query, sort),
      Promise.all([
        repositories.reports.totals(query),
        repositories.reports.spendingByCategory(query),
        barDates ? repositories.reports.daily(query) : [],
      ]),
    ]).then(([list, reports]) => {
      if (!active) return;
      const failure = [list, reports].find((result) => result.status === 'rejected');
      // On failure show the reason, never results that belong to a previous filter.
      setResults({
        transactions: list.status === 'fulfilled' ? list.value : [],
        summary:
          reports.status === 'fulfilled'
            ? {
                period: periodLabel(query),
                barDates,
                totals: reports.value[0],
                spending: reports.value[1],
                daily: reports.value[2],
              }
            : null,
        problem: failure ? messageOf(failure.reason) : '',
      });
    });
    return () => {
      active = false;
    };
  }, [repositories, filter, search, sort, revision, writes, messageOf, periodLabel]);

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
  }, [repositories, revision, writes, messageOf]);

  useEffect(() => {
    let active = true;
    Promise.all([
      createCategoriesRepository(db).list(),
      createAccountsRepository(db).list(),
      createSettingsRepository(db).get(),
    ]).then(
      ([categories, accounts, settings]) => {
        if (!active) return;
        setReference({ categories, accounts, settings });
        setPreferredCurrency(settings.preferredCurrencyCode ?? '');
      },
      (error: unknown) => {
        if (active) setProblem(messageOf(error));
      },
    );
    return () => {
      active = false;
    };
  }, [db, messageOf]);

  const names = useMemo(
    () => new Map([...(reference?.categories ?? []), ...(reference?.accounts ?? [])].map((item) => [item.id, labelOf(item)])),
    [reference, labelOf],
  );

  const open = useCallback((editing: Transaction | null) => {
    setMessage('');
    setEntry({ editing });
  }, []);

  const remove = useCallback(
    async (transaction: Transaction) => {
      try {
        await repositories.transactions.delete(transaction.id);
        setMessage('');
        setWrites((current) => current + 1);
      } catch (error) {
        alertProblem(error);
      }
    },
    [repositories, alertProblem],
  );

  const renderItem = useCallback(
    ({ item }: { item: Transaction }) => (
      <TransactionRow
        transaction={item}
        category={names.get(item.categoryId)}
        account={item.accountId ? names.get(item.accountId) : undefined}
        onEdit={open}
        onDelete={remove}
      />
    ),
    [names, open, remove],
  );

  const header = (
    <View style={styles.listHeader}>
      <Button title={t('New transaction')} disabled={reference === null} onPress={() => open(null)} />
      {message ? <Text accessibilityRole="alert">{message}</Text> : null}
      {/* Above everything whose height depends on the results, so that it stays put while typing. */}
      <TextInput
        style={styles.input}
        accessibilityLabel={t('Search')}
        placeholder={t('Search notes, categories and accounts')}
        autoCorrect={false}
        clearButtonMode="while-editing"
        value={searchText}
        onChangeText={setSearchText}
      />
      <Options<TransactionSort>
        options={SORTS.map((value) => ({ value, label: t(value) }))}
        selected={sort}
        onSelect={(value) => setSort(value)}
      />
      {problem || results.problem ? (
        <Text style={styles.problem} accessibilityRole="alert">
          {problem || results.problem}
        </Text>
      ) : null}
      {results.summary ? <TotalsSummary {...results.summary} /> : null}
      <TransactionFilters
        filter={filter}
        categories={reference?.categories ?? []}
        accounts={reference?.accounts ?? []}
        currencies={currencies}
        periodRules={reference?.settings ?? null}
        onChange={setFilter}
      />
      <Text style={styles.heading}>
        {t('Transactions ({count})', { count: results.transactions.length })}
      </Text>
    </View>
  );

  return (
    <>
      <FlatList
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        data={results.transactions}
        keyExtractor={({ id }) => id}
        renderItem={renderItem}
        ListHeaderComponent={header}
      />
      {entry && reference ? (
        <Modal animationType="slide" backdropColor={colors.background} onRequestClose={() => setEntry(null)}>
          <EntryForm
            db={db}
            editing={entry.editing}
            categories={reference.categories}
            accounts={reference.accounts}
            preferredCurrency={preferredCurrency}
            firstDayOfWeek={reference.settings.firstDayOfWeek}
            onSaved={(saved, newCurrency) => {
              setEntry(null);
              setMessage(saved);
              if (newCurrency) setPreferredCurrency(newCurrency);
              setWrites((current) => current + 1);
            }}
            onCancel={() => setEntry(null)}
          />
        </Modal>
      ) : null}
    </>
  );
}
