import { StyleSheet, View } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';

import { ringSlices, shares } from '../domain/ring.ts';
import type { CategorySpending } from '../repositories/reports.ts';
import { useDisplay } from './display.tsx';
import { Text } from './elements.tsx';

const SIZE = 180;
const THICKNESS = 26;
const GAP = 2;
const RADIUS = (SIZE - THICKNESS) / 2;
const LENGTH = 2 * Math.PI * RADIUS;

/** Expenses of one currency by category, largest first: a ring, and a list with the exact amounts. */
export function SpendingRing({ spending }: { spending: CategorySpending[] }) {
  const { t, money, styles, colors } = useDisplay();
  const amounts = spending.map(({ totalMinor }) => totalMinor);
  const slices = ringSlices(amounts, colors.ring.length);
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
                  stroke={isRest ? colors.ringRest : colors.ring[index]}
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
          <View style={[ownStyles.swatch, { backgroundColor: colors.ring[index] ?? colors.ringRest }]} />
          <Text style={styles.grow}>{categoryName}</Text>
          <Text>
            {money(totalMinor, currencyCode)} · {percentages[index] || '<1'}%
          </Text>
        </View>
      ))}
      {spending.length > colors.ring.length ? (
        <Text>{t('The gray part is all categories marked gray, together.')}</Text>
      ) : null}
    </>
  );
}

const ownStyles = StyleSheet.create({
  ring: { alignItems: 'center', paddingVertical: 10 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  swatch: { width: 14, height: 14, borderRadius: 3 },
});
