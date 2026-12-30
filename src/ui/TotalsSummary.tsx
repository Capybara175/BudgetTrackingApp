import { StyleSheet, Text, View } from 'react-native';

import { formatAmount } from '../domain/money.ts';
import type { CategorySpending, CurrencyTotals } from '../repositories/reports.ts';

interface Props {
  totals: CurrencyTotals[];
  spending: CategorySpending[];
}

export function TotalsSummary({ totals, spending }: Props) {
  return (
    <>
      <Text style={styles.heading}>Totals</Text>
      {totals.length === 0 ? <Text>No matching transactions</Text> : null}
      {totals.map(({ currencyCode, incomeMinor, expenseMinor, netMinor }) => (
        <View key={currencyCode} style={styles.currency}>
          <Text style={styles.code}>{currencyCode}</Text>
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

const styles = StyleSheet.create({
  heading: { fontSize: 18, fontWeight: '600', marginTop: 10 },
  currency: { gap: 2 },
  code: { fontWeight: '600' },
});
