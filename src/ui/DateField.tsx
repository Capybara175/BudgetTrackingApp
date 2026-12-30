import { useState } from 'react';
import { Button, Keyboard, Text, TextInput, View } from 'react-native';

import { monthOf, monthWeeks, moveMonth, type IsoMonth } from '../domain/calendar.ts';
import { isIsoDate, toIsoDate } from '../domain/date.ts';
import { styles } from './shared.tsx';

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

interface Props {
  value: string;
  placeholder: string;
  firstDayOfWeek: number;
  onChange(date: string): void;
}

/** A date can be typed or picked from a calendar. */
export function DateField({ value, placeholder, firstDayOfWeek, onChange }: Props) {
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
          accessibilityLabel="Date"
          placeholder={placeholder}
          keyboardType="numbers-and-punctuation"
          value={value}
          onChangeText={onChange}
        />
        <Button title={month === null ? 'Calendar' : 'Close'} onPress={toggle} />
      </View>
      {month !== null ? (
        <View>
          <View style={styles.gridRow}>
            <Button title="‹" accessibilityLabel="Previous month" onPress={() => setMonth(moveMonth(month, -1))} />
            <Text style={[styles.strong, styles.gridText]}>{month}</Text>
            <Button title="›" accessibilityLabel="Next month" onPress={() => setMonth(moveMonth(month, 1))} />
          </View>
          <View style={styles.gridRow}>
            {WEEKDAYS.map((_, index) => {
              const name = WEEKDAYS[(index + firstDayOfWeek) % 7];
              return (
                <Text key={name} style={styles.gridText}>
                  {name}
                </Text>
              );
            })}
          </View>
          {monthWeeks(month, firstDayOfWeek).map((week, index) => (
            <View key={index} style={styles.gridRow}>
              {week.map((date, weekday) => (
                <View key={weekday} style={styles.grow}>
                  {date ? (
                    <Button
                      title={date === selected ? `[${Number(date.slice(8))}]` : String(Number(date.slice(8)))}
                      accessibilityLabel={date === selected ? `${date}, chosen` : date}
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
