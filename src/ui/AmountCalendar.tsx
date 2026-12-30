import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { DayAmounts } from '../domain/analytics.ts';
import { weeksBetween } from '../domain/calendar.ts';
import type { Period } from '../domain/period.ts';
import type { IsoDate } from '../domain/types.ts';
import { MEASURE_LABELS, type Measure } from './AmountBars.tsx';
import { useDisplay } from './display.tsx';
import { Text } from './elements.tsx';
import { WeekdayNames } from './shared.tsx';

interface Props {
  period: Period;
  /** One entry for every day of the period. */
  days: DayAmounts[];
  measure: Measure;
  currencyCode: string;
  firstDayOfWeek: number;
}

/** The amount of every day. Tapping a day shows its income and expenses in full. */
export function AmountCalendar({ period, days, measure, currencyCode, firstDayOfWeek }: Props) {
  const { t, money: format, settings, tap, styles, colors } = useDisplay();
  const [chosen, setChosen] = useState<IsoDate | null>(null);
  const byDate = new Map(days.map((day) => [day.date, day]));
  const chosenDay = chosen === null ? undefined : byDate.get(chosen);
  const money = (minor: number) => format(minor, currencyCode);

  return (
    <View>
      <WeekdayNames firstDayOfWeek={firstDayOfWeek} />
      {weeksBetween(period, firstDayOfWeek).map((week, index) => (
        <View key={index} style={styles.gridRow}>
          {week.map((date, weekday) => {
            const day = date ? byDate.get(date) : undefined;
            if (!day) return <View key={weekday} style={[styles.grow, ownStyles.day, ownStyles.blank]} />;
            // The first day and each first of a month also say which month it is.
            const isNewMonth = day.date === period.from || day.date.endsWith('-01');
            return (
              <Pressable
                key={weekday}
                style={[styles.grow, ownStyles.day, { borderColor: day.date === chosen ? colors.bar : colors.cell }]}
                accessibilityRole="button"
                accessibilityState={{ selected: day.date === chosen }}
                accessibilityLabel={`${day.date}, ${t(MEASURE_LABELS[measure])} ${money(day[measure])}`}
                onPress={() => {
                  tap();
                  setChosen(day.date === chosen ? null : day.date);
                }}
              >
                <Text style={[styles.small, styles.strong]}>{isNewMonth ? day.date.slice(5) : Number(day.date.slice(8))}</Text>
                <Text style={styles.small} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>
                  {day[measure] === 0 && !settings.hidesAmounts ? '0' : money(day[measure])}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ))}
      <Text accessibilityLiveRegion="polite" style={ownStyles.detail}>
        {chosenDay
          ? t('{date}: income {income}, expenses {expenses} {currency}', {
              date: chosenDay.date,
              income: money(chosenDay.incomeMinor),
              expenses: money(chosenDay.expenseMinor),
              currency: currencyCode,
            })
          : t('Tap a day to see its income and expenses.')}
      </Text>
    </View>
  );
}

const ownStyles = StyleSheet.create({
  /** Every cell has the same border and padding, because these would otherwise change its width. */
  day: { minHeight: 44, padding: 1, alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  blank: { borderColor: 'transparent' },
  detail: { marginTop: 6 },
});
