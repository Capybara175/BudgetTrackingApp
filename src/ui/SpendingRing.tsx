import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';

import { formatAmount } from '../domain/money.ts';
import { ringSlices, shares } from '../domain/ring.ts';
import type { CategorySpending } from '../repositories/reports.ts';
import { styles } from './shared.tsx';

/** In this order neighbors stay distinguishable with color blindness. Checked on white only. */
const COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac'];
const REST_COLOR = '#767676';

const SIZE = 180;
const THICKNESS = 26;
const GAP = 2;
const RADIUS = (SIZE - THICKNESS) / 2;
const LENGTH = 2 * Math.PI * RADIUS;

/** Expenses of one currency by category, largest first: a ring, and a list with the exact amounts. */
export function SpendingRing({ spending }: { spending: CategorySpending[] }) {
  const amounts = spending.map(({ totalMinor }) => totalMinor);
  const slices = ringSlices(amounts, COLORS.length);
  const percentages = shares(amounts);
  const gap = slices.length > 1 ? GAP : 0;

  return (
    <>
      {/* The list below says the same in text, so a screen reader skips the drawing. */}
      <View style={ownStyles.ring} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Svg width={SIZE} height={SIZE}>
          <G rotation={-90} origin={`${SIZE / 2}, ${SIZE / 2}`}>
            {slices.map(({ start, length, isRest }, index) => {
              const drawn = Math.max(length * LENGTH - gap, 1); // A slice can be shorter than the gap.
              return (
                <Circle
                  key={index}
                  cx={SIZE / 2}
                  cy={SIZE / 2}
                  r={RADIUS}
                  fill="none"
                  stroke={isRest ? REST_COLOR : COLORS[index]}
                  strokeWidth={THICKNESS}
                  strokeDasharray={[drawn, LENGTH - drawn]}
                  strokeDashoffset={-start * LENGTH}
                />
              );
            })}
          </G>
        </Svg>
      </View>
      {spending.map(({ categoryId, categoryName, currencyCode, totalMinor }, index) => (
        <View key={categoryId} style={ownStyles.line} accessible>
          <View style={[ownStyles.swatch, { backgroundColor: COLORS[index] ?? REST_COLOR }]} />
          <Text style={styles.grow}>{categoryName}</Text>
          <Text>
            {formatAmount(totalMinor, currencyCode)} · {percentages[index] || '<1'}%
          </Text>
        </View>
      ))}
      {spending.length > COLORS.length ? <Text>The gray part is all categories marked gray, together.</Text> : null}
    </>
  );
}

const ownStyles = StyleSheet.create({
  ring: { alignItems: 'center', paddingVertical: 10 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  swatch: { width: 14, height: 14, borderRadius: 3 },
});
