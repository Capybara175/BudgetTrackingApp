import { useEffect, useRef, useState } from 'react';
import { Button, ScrollView, Text, TextInput } from 'react-native';

import { toIsoDate } from '../domain/date.ts';
import { periodContaining, type PeriodRules } from '../domain/period.ts';
import { createSettingsRepository } from '../repositories/settings.ts';
import { messageOf, Options, styles, type ScreenProps } from './shared.tsx';

/** Values as in JavaScript's `getDay`, but listed from Monday. */
const DAYS = [
  { value: '1', label: 'Monday' },
  { value: '2', label: 'Tuesday' },
  { value: '3', label: 'Wednesday' },
  { value: '4', label: 'Thursday' },
  { value: '5', label: 'Friday' },
  { value: '6', label: 'Saturday' },
  { value: '0', label: 'Sunday' },
];

export function PreferencesScreen({ db }: ScreenProps) {
  const [repository] = useState(() => createSettingsRepository(db));
  /** Null until loaded, so that saving cannot replace settings that were never shown. */
  const [saved, setSaved] = useState<PeriodRules | null>(null);
  const [monthStart, setMonthStart] = useState('');
  const [firstDay, setFirstDay] = useState('');
  const [message, setMessage] = useState('');
  const saving = useRef(false);

  useEffect(() => {
    let active = true;
    repository.get().then(
      (settings) => {
        if (!active) return;
        setSaved(settings);
        setMonthStart(String(settings.monthStartDay));
        setFirstDay(String(settings.firstDayOfWeek));
      },
      (error: unknown) => {
        if (active) setMessage(messageOf(error));
      },
    );
    return () => {
      active = false;
    };
  }, [repository]);

  async function save() {
    if (saving.current) return;
    saving.current = true;
    try {
      const typed = monthStart.trim();
      // Anything but digits becomes 0, which the repository refuses with an explanation.
      const rules = { monthStartDay: /^\d+$/.test(typed) ? Number(typed) : 0, firstDayOfWeek: Number(firstDay) };
      await repository.setPeriodRules(rules);
      setSaved(rules);
      setMessage('Saved');
    } catch (error) {
      setMessage(messageOf(error));
    } finally {
      saving.current = false;
    }
  }

  const describe = (kind: 'week' | 'month', rules: PeriodRules) => {
    const { from, to } = periodContaining(toIsoDate(new Date()), kind, rules);
    return `${from} to ${to}`;
  };

  return (
    <ScrollView
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <Text style={styles.heading}>Periods</Text>
      <Text>The month starts on day (1 to 31). A shorter month starts on its last day.</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel="Month start day"
        keyboardType="number-pad"
        maxLength={2}
        value={monthStart}
        onChangeText={setMonthStart}
      />
      <Text>The week starts on:</Text>
      <Options options={DAYS} selected={firstDay} onSelect={(value) => setFirstDay(value)} />
      {message ? <Text accessibilityRole="alert">{message}</Text> : null}
      <Button title="Save preferences" disabled={saved === null} onPress={() => void save()} />
      {saved ? (
        <>
          <Text>This month: {describe('month', saved)}</Text>
          <Text>This week: {describe('week', saved)}</Text>
        </>
      ) : null}
    </ScrollView>
  );
}
