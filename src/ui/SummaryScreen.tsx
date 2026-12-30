import { useEffect, useMemo, useState } from 'react';
import { AppState, Button, ScrollView, Text, View } from 'react-native';

import { toIsoDate } from '../domain/date.ts';
import { formatAmount } from '../domain/money.ts';
import { PERIOD_KINDS, periodContaining, type PeriodKind } from '../domain/period.ts';
import type { TransactionFilter } from '../domain/transaction-filter.ts';
import type { Account, Settings } from '../domain/types.ts';
import { createAccountsRepository } from '../repositories/accounts.ts';
import { createReportsRepository, type CategorySpending, type CurrencyTotals } from '../repositories/reports.ts';
import { createSettingsRepository } from '../repositories/settings.ts';
import { messageOf, Options, periodLabel, styles, type ScreenProps } from './shared.tsx';
import { SourceFilters } from './SourceFilters.tsx';
import { SpendingRing } from './SpendingRing.tsx';

interface Reference {
  accounts: Account[];
  settings: Settings;
  currencies: string[];
}

interface Results {
  period: string;
  totals: CurrencyTotals[];
  spending: CategorySpending[];
}

export function SummaryScreen({ db, revision }: ScreenProps) {
  const [reports] = useState(() => createReportsRepository(db));
  /** Null until loaded, because the settings decide where a period starts. */
  const [reference, setReference] = useState<Reference | null>(null);
  const [kind, setKind] = useState<PeriodKind | 'all'>('month');
  /** 0 is the period that contains today, and -1 the one before. */
  const [offset, setOffset] = useState(0);
  const [source, setSource] = useState<Pick<TransactionFilter, 'accountId' | 'currencyCode'>>({});
  const [results, setResults] = useState<Results | null>(null);
  const [problem, setProblem] = useState('');
  const [today, setToday] = useState(() => toIsoDate(new Date()));

  useEffect(() => {
    // The app can stay in memory for days, so the current period may have changed since.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setToday(toIsoDate(new Date()));
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([createAccountsRepository(db).list(), createSettingsRepository(db).get(), reports.currencies()]).then(
      ([accounts, settings, currencies]) => {
        if (active) setReference({ accounts, settings, currencies });
      },
      (error: unknown) => {
        if (active) setProblem(messageOf(error));
      },
    );
    return () => {
      active = false;
    };
  }, [db, reports, revision]);

  const settings = reference?.settings;
  const filter = useMemo<TransactionFilter | null>(
    () => (settings ? { ...(kind !== 'all' && periodContaining(today, kind, settings, offset)), ...source } : null),
    [settings, today, kind, offset, source],
  );

  useEffect(() => {
    if (!filter) return;
    let active = true; // Ignore an answer that arrives after another period was chosen.
    Promise.all([reports.totals(filter), reports.spendingByCategory(filter)]).then(
      ([totals, spending]) => {
        if (!active) return;
        setResults({ period: periodLabel(filter), totals, spending });
        setProblem('');
      },
      (error: unknown) => {
        if (!active) return;
        // Never leave figures that belong to another period.
        setResults(null);
        setProblem(messageOf(error));
      },
    );
    return () => {
      active = false;
    };
  }, [reports, filter, revision]);

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Options
        options={[...PERIOD_KINDS.map((value) => ({ value, label: value })), { value: 'all', label: 'all dates' }]}
        selected={kind}
        onSelect={(value) => {
          setKind(value);
          setOffset(0);
        }}
      />
      {kind === 'all' ? null : (
        <View style={styles.row}>
          <Button title="‹ Earlier" accessibilityLabel={`Earlier ${kind}`} onPress={() => setOffset((n) => n - 1)} />
          <Button title={`This ${kind}`} disabled={offset === 0} onPress={() => setOffset(0)} />
          <Button title="Later ›" accessibilityLabel={`Later ${kind}`} onPress={() => setOffset((n) => n + 1)} />
        </View>
      )}
      {reference ? (
        <SourceFilters
          selected={source}
          accounts={reference.accounts}
          currencies={reference.currencies}
          onChange={setSource}
        />
      ) : null}
      {problem ? (
        <Text style={styles.problem} accessibilityRole="alert">
          {problem}
        </Text>
      ) : null}
      {results ? (
        <>
          <Text style={styles.heading}>{results.period}</Text>
          {results.totals.length === 0 ? <Text>No transactions</Text> : null}
          {results.totals.map(({ currencyCode, incomeMinor, expenseMinor, netMinor }) => (
            <View key={currencyCode} style={styles.item}>
              <Text style={styles.strong}>{currencyCode}</Text>
              <Text>Income: {formatAmount(incomeMinor, currencyCode)}</Text>
              <Text>Expenses: {formatAmount(expenseMinor, currencyCode)}</Text>
              <Text>Net: {formatAmount(netMinor, currencyCode)}</Text>
              {expenseMinor > 0 ? (
                <SpendingRing spending={results.spending.filter((item) => item.currencyCode === currencyCode)} />
              ) : null}
            </View>
          ))}
        </>
      ) : null}
    </ScrollView>
  );
}
