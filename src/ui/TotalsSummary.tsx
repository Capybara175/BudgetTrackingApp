import { Text, View } from 'react-native';

import { formatAmount } from '../domain/money.ts';
import type { CategorySpending, CurrencyTotals } from '../repositories/reports.ts';
import { styles } from './shared.tsx';

interface Props {
  /** The dates that the totals cover. */
  period: string;
  totals: CurrencyTotals[];
  spending: CategorySpending[];
}

export function TotalsSummary({ period, totals, spending }: Props) {
  return (
    <>
      <Text style={styles.heading}>Totals, {period}</Text>
      {totals.length === 0 ? <Text>No matching transactions</Text> : null}
      {totals.map(({ currencyCode, incomeMinor, expenseMinor, netMinor }) => (
        <View key={currencyCode}>
          <Text style={styles.strong}>{currencyCode}</Text>
          <Text>Income: {formatAmount(incomeMinor, currencyCode)}</Text>
          <Text>Expenses: {formatAmount(expenseMinor, currencyCode)}</Text>
          <Text>Net: {formatAmount(netMinor, currencyCode)}</Text>
          {spending
            .filter((item) => item.currencyCode === currencyCode)
            .map((item) => (
              <Text key={item.categoryId}>
                {'  '}
                {item.categoryName}: {formatAmount(item.totalMinor, currencyCode)}
              </Text>
            ))}
        </View>
      ))}
    </>
  );
}
