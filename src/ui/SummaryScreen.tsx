import { useEffect, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';

import type { TransactionFilter } from '../domain/transaction-filter.ts';
import type { Account, Settings } from '../domain/types.ts';
import { createAccountsRepository } from '../repositories/accounts.ts';
import { createReportsRepository, type CategorySpending, type CurrencyTotals } from '../repositories/reports.ts';
import { createSettingsRepository } from '../repositories/settings.ts';
import { useDisplay } from './display.tsx';
import { Text } from './elements.tsx';
import { PeriodPicker, useToday, viewedPeriod, type PeriodView } from './PeriodPicker.tsx';
import { type ScreenProps } from './shared.tsx';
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
  const { t, money, messageOf, periodLabel, styles } = useDisplay();
  const [reports] = useState(() => createReportsRepository(db));
  /** Null until loaded, because the settings decide where a period starts. */
  const [reference, setReference] = useState<Reference | null>(null);
  const [view, setView] = useState<PeriodView>({ kind: 'month', date: null });
  const [source, setSource] = useState<Pick<TransactionFilter, 'accountId' | 'currencyCode'>>({});
  const [results, setResults] = useState<Results | null>(null);
  const [problem, setProblem] = useState('');
  const today = useToday();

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
  }, [db, reports, revision, messageOf]);

  const settings = reference?.settings ?? null;
  const filter = useMemo<TransactionFilter | null>(
    () => settings && { ...viewedPeriod(view, today, settings), ...source },
    [settings, view, today, source],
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
  }, [reports, filter, revision, messageOf, periodLabel]);

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <PeriodPicker view={view} today={today} rules={settings} offersAll onChange={setView} />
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
          {results.totals.length === 0 ? <Text>{t('No transactions')}</Text> : null}
          {results.totals.map(({ currencyCode, incomeMinor, expenseMinor, netMinor }) => (
            <View key={currencyCode} style={styles.item}>
              <Text style={styles.strong}>{currencyCode}</Text>
              <Text>{t('Income: {amount}', { amount: money(incomeMinor, currencyCode) })}</Text>
              <Text>{t('Expenses: {amount}', { amount: money(expenseMinor, currencyCode) })}</Text>
              <Text>{t('Net: {amount}', { amount: money(netMinor, currencyCode) })}</Text>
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
