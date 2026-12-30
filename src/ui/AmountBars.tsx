import { StyleSheet, Text, View } from 'react-native';

import type { Amounts } from '../domain/analytics.ts';
import { formatAmount } from '../domain/money.ts';
import { styles } from './shared.tsx';

export type Measure = 'expenseMinor' | 'incomeMinor';
export const measureLabel = (measure: Measure) => (measure === 'incomeMinor' ? 'Income' : 'Expenses');

interface Props {
  /** In order of time; `label` says when. */
  bars: (Amounts & { label: string })[];
  measure: Measure;
  /** What one bar stands for. */
  unit: 'day' | 'month';
  currencyCode: string;
}

/** One bar for each day or month. The highest amount is written out, because the bars have no scale. */
export function AmountBars({ bars, measure, unit, currencyCode }: Props) {
  const highest = bars.reduce<Props['bars'][number] | undefined>(
    (best, bar) => (best === undefined || bar[measure] > best[measure] ? bar : best),
    undefined,
  );
  if (!highest) return null;
  const top = highest[measure];
  const margin = bars.length > 31 ? 0.5 : 1;

  return (
    <View style={ownStyles.chart}>
      <Text>
        {measureLabel(measure)} per {unit}
        {top > 0 ? `, highest: ${formatAmount(top, currencyCode)} on ${highest.label}` : ': none'}
      </Text>
      {/* A screen reader has the sentence above, and skips the drawing. */}
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={ownStyles.bars}>
          {bars.map((bar) => {
            const amount = bar[measure];
            return (
              <View key={bar.label} style={[ownStyles.slot, { marginHorizontal: margin }]}>
                {amount > 0 ? <View style={[ownStyles.bar, { height: `${(amount / top) * 100}%` }]} /> : null}
              </View>
            );
          })}
        </View>
        <View style={ownStyles.ends}>
          <Text style={styles.small}>{bars[0]?.label}</Text>
          <Text style={styles.small}>{bars.at(-1)?.label}</Text>
        </View>
      </View>
    </View>
  );
}

const ownStyles = StyleSheet.create({
  chart: { gap: 4, paddingVertical: 6 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', height: 110, borderBottomWidth: 1, borderColor: '#bbb' },
  slot: { flex: 1, height: '100%', justifyContent: 'flex-end', alignItems: 'center' },
  /** At least one point high, so that a small amount does not look like none. */
  bar: { width: '100%', maxWidth: 24, minHeight: 1, backgroundColor: '#257de0', borderTopLeftRadius: 2, borderTopRightRadius: 2 },
  ends: { flexDirection: 'row', justifyContent: 'space-between' },
});
