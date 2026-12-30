import { useState } from 'react';
import { Keyboard, View } from 'react-native';

import { monthOf, monthWeeks, moveMonth, type IsoMonth } from '../domain/calendar.ts';
import { isIsoDate, toIsoDate } from '../domain/date.ts';
import { useDisplay } from './display.tsx';
import { Button, Text, TextInput } from './elements.tsx';
import { WeekdayNames } from './shared.tsx';

interface Props {
  value: string;
  placeholder: string;
  firstDayOfWeek: number;
  onChange(date: string): void;
}

/** A date can be typed or picked from a calendar. */
export function DateField({ value, placeholder, firstDayOfWeek, onChange }: Props) {
  const { t, styles } = useDisplay();
  /** The month shown, or null while the calendar is closed. */
  const [month, setMonth] = useState<IsoMonth | null>(null);
  const selected = value.trim();

  function toggle() {
    Keyboard.dismiss();
    setMonth(month === null ? monthOf(isIsoDate(selected) ? selected : toIsoDate(new Date())) : null);
  }

  return (
    <>
      <View style={styles.gridRow}>
        <TextInput
          style={[styles.input, styles.grow]}
          accessibilityLabel={t('Date')}
          placeholder={placeholder}
          keyboardType="numbers-and-punctuation"
          value={value}
          onChangeText={onChange}
        />
        <Button title={t(month === null ? 'Calendar' : 'Close')} onPress={toggle} />
      </View>
      {month !== null ? (
        <View>
          <View style={styles.gridRow}>
            <Button title="‹" accessibilityLabel={t('Previous month')} onPress={() => setMonth(moveMonth(month, -1))} />
            <Text style={[styles.strong, styles.gridText]}>{month}</Text>
            <Button title="›" accessibilityLabel={t('Next month')} onPress={() => setMonth(moveMonth(month, 1))} />
          </View>
          <WeekdayNames firstDayOfWeek={firstDayOfWeek} />
          {monthWeeks(month, firstDayOfWeek).map((week, index) => (
            <View key={index} style={styles.gridRow}>
              {week.map((date, weekday) => (
                <View key={weekday} style={styles.grow}>
                  {date ? (
                    <Button
                      title={date === selected ? `[${Number(date.slice(8))}]` : String(Number(date.slice(8)))}
                      accessibilityLabel={date === selected ? t('{date}, chosen', { date }) : date}
                      onPress={() => {
                        onChange(date);
                        setMonth(null);
                      }}
                    />
                  ) : null}
                </View>
              ))}
            </View>
          ))}
        </View>
      ) : null}
    </>
  );
}
