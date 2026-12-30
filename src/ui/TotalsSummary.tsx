import { View } from 'react-native';

import { fillDays } from '../domain/analytics.ts';
import type { Period } from '../domain/period.ts';
import type { CategorySpending, CurrencyDay, CurrencyTotals } from '../repositories/reports.ts';
import { AmountBars } from './AmountBars.tsx';
import { useDisplay } from './display.tsx';
import { Text } from './elements.tsx';

interface Props {
  /** The dates that the totals cover. */
  period: string;
  /** The dates to draw a bar for each day of, or null for no bars. */
  barDates: Period | null;
  daily: CurrencyDay[];
  totals: CurrencyTotals[];
  spending: CategorySpending[];
}

export function TotalsSummary({ period, barDates, daily, totals, spending }: Props) {
  const { t, money, styles } = useDisplay();
  return (
    <>
      <Text style={styles.heading}>{t('Totals, {period}', { period })}</Text>
      {totals.length === 0 ? <Text>{t('No matching transactions')}</Text> : null}
      {totals.map(({ currencyCode, incomeMinor, expenseMinor, netMinor }) => (
        <View key={currencyCode}>
          <Text style={styles.strong}>{currencyCode}</Text>
          <Text>{t('Income: {amount}', { amount: money(incomeMinor, currencyCode) })}</Text>
          <Text>{t('Expenses: {amount}', { amount: money(expenseMinor, currencyCode) })}</Text>
          <Text>{t('Net: {amount}', { amount: money(netMinor, currencyCode) })}</Text>
          {barDates ? (
            <AmountBars
              bars={fillDays(barDates, daily.filter((day) => day.currencyCode === currencyCode)).map((day) => ({
                ...day,
                label: day.date,
              }))}
              // Filters can leave only income, and then empty expense bars would say nothing.
              measure={expenseMinor === 0 && incomeMinor > 0 ? 'incomeMinor' : 'expenseMinor'}
              unit="day"
              currencyCode={currencyCode}
            />
          ) : null}
          {spending
            .filter((item) => item.currencyCode === currencyCode)
            .map((item) => (
              <Text key={item.categoryId}>
                {'  '}
                {item.categoryName}: {money(item.totalMinor, currencyCode)}
              </Text>
            ))}
        </View>
      ))}
    </>
  );
}
