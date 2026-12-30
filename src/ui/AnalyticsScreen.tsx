import { useEffect, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { amountsIn, fillDays, type DayAmounts } from '../domain/analytics.ts';
import { incomeLeftPercent } from '../domain/money.ts';
import { monthsIn, type Period } from '../domain/period.ts';
import type { TransactionFilter } from '../domain/transaction-filter.ts';
import type { Account, Settings } from '../domain/types.ts';
import { createAccountsRepository } from '../repositories/accounts.ts';
import { createReportsRepository, type CurrencyTotals } from '../repositories/reports.ts';
import { createSettingsRepository } from '../repositories/settings.ts';
import { AmountBars, MEASURE_LABELS, type Measure } from './AmountBars.tsx';
import { AmountCalendar } from './AmountCalendar.tsx';
import { useDisplay } from './display.tsx';
import { Button, Text } from './elements.tsx';
import { PeriodPicker, useToday, viewedPeriod, type PeriodView } from './PeriodPicker.tsx';
import { Options, type ScreenProps } from './shared.tsx';
import { SourceFilters } from './SourceFilters.tsx';

interface Reference {
  accounts: Account[];
  settings: Settings;
  currencies: string[];
}

interface Results {
  /** What the figures belong to, which can briefly differ from what is chosen. */
  period: Period;
  kind: PeriodView['kind'];
  currencies: (CurrencyTotals & { days: DayAmounts[] })[];
}

export function AnalyticsScreen({ db, revision }: ScreenProps) {
  const { t, money, messageOf, periodLabel, styles } = useDisplay();
  const [reports] = useState(() => createReportsRepository(db));
  /** Null until loaded, because the settings decide where a period starts. */
  const [reference, setReference] = useState<Reference | null>(null);
  const [view, setView] = useState<PeriodView>({ kind: 'month', date: null });
  const [source, setSource] = useState<Pick<TransactionFilter, 'accountId' | 'currencyCode'>>({});
  const [measure, setMeasure] = useState<Measure>('expenseMinor');
  const [leftAs, setLeftAs] = useState<'amount' | 'percentage'>('amount');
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
  const period = useMemo(() => settings && viewedPeriod(view, today, settings), [view, today, settings]);

  useEffect(() => {
    if (!period) return;
    let active = true; // Ignore an answer that arrives after another period was chosen.
    const filter = { ...period, ...source };
    Promise.all([reports.totals(filter), reports.daily(filter)]).then(
      ([totals, daily]) => {
        if (!active) return;
        const currencies = totals.map((total) => ({
          ...total,
          days: fillDays(period, daily.filter(({ currencyCode }) => currencyCode === total.currencyCode)),
        }));
        setResults({ period, kind: view.kind, currencies });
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
  }, [reports, period, view.kind, source, revision, messageOf]);

  function incomeLeft({ incomeMinor, expenseMinor, netMinor, currencyCode }: CurrencyTotals): string {
    if (leftAs === 'amount') return money(netMinor, currencyCode);
    const percent = incomeLeftPercent(incomeMinor, expenseMinor);
    return percent === null ? '–' : `${percent}%`;
  }

  function months(shown: Period, days: DayAmounts[], currencyCode: string, rules: Settings) {
    const bars = monthsIn(shown, rules).map((month) => ({ ...amountsIn(days, month), label: month.from, month }));
    return (
      <>
        <AmountBars bars={bars} measure={measure} unit="month" currencyCode={currencyCode} />
        {bars.map(({ month, ...amounts }) => (
          <View key={month.from} style={styles.gridRow}>
            <Text style={styles.grow}>
              {periodLabel(month)}: {money(amounts[measure], currencyCode)}
            </Text>
            <Button
              title={t('Open')}
              accessibilityLabel={t('Open month {period}', { period: periodLabel(month) })}
              onPress={() => setView({ kind: 'month', date: month.from })}
            />
          </View>
        ))}
      </>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <PeriodPicker view={view} today={today} rules={settings} onChange={setView} />
      {reference ? (
        <SourceFilters
          selected={source}
          accounts={reference.accounts}
          currencies={reference.currencies}
          onChange={setSource}
        />
      ) : null}
      <Options<Measure>
        options={(['expenseMinor', 'incomeMinor'] as const).map((value) => ({ value, label: t(MEASURE_LABELS[value]) }))}
        selected={measure}
        onSelect={(value) => setMeasure(value)}
      />
      <Options<'amount' | 'percentage'>
        options={[
          { value: 'amount', label: t('income left as amount') },
          { value: 'percentage', label: t('as percentage') },
        ]}
        selected={leftAs}
        onSelect={(value) => setLeftAs(value)}
      />
      {problem ? (
        <Text style={styles.problem} accessibilityRole="alert">
          {problem}
        </Text>
      ) : null}
      {results && settings ? (
        <>
          <Text style={styles.heading}>{periodLabel(results.period)}</Text>
          {results.currencies.length === 0 ? <Text>{t('No transactions: every day is zero.')}</Text> : null}
          {results.currencies.map(({ days, ...totals }) => {
            const { currencyCode } = totals;
            return (
              <View key={currencyCode} style={styles.item}>
                <Text style={styles.strong}>{currencyCode}</Text>
                <Text>{t('Income: {amount}', { amount: money(totals.incomeMinor, currencyCode) })}</Text>
                <Text>{t('Expenses: {amount}', { amount: money(totals.expenseMinor, currencyCode) })}</Text>
                <Text>{t('Income left: {amount}', { amount: incomeLeft(totals) })}</Text>
                {results.kind === 'year' ? (
                  months(results.period, days, currencyCode, settings)
                ) : (
                  <>
                    <AmountBars
                      bars={days.map((day) => ({ ...day, label: day.date }))}
                      measure={measure}
                      unit="day"
                      currencyCode={currencyCode}
                    />
                    <AmountCalendar
                      period={results.period}
                      days={days}
                      measure={measure}
                      currencyCode={currencyCode}
                      firstDayOfWeek={settings.firstDayOfWeek}
                    />
                  </>
                )}
              </View>
            );
          })}
        </>
      ) : null}
    </ScrollView>
  );
}
