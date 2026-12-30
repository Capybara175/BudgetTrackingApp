import { useEffect, useRef, useState } from 'react';

import type { Database } from '../db/database.ts';
import { toIsoDate } from '../domain/date.ts';
import { periodContaining, type PeriodKind, type PeriodRules } from '../domain/period.ts';
import { createSettingsRepository } from '../repositories/settings.ts';
import { useDisplay } from './display.tsx';
import { Button, Text, TextInput } from './elements.tsx';
import { Options } from './shared.tsx';

/** Values as in JavaScript's `getDay`, but listed from Monday. */
const DAYS = [
  ['1', 'Monday'],
  ['2', 'Tuesday'],
  ['3', 'Wednesday'],
  ['4', 'Thursday'],
  ['5', 'Friday'],
  ['6', 'Saturday'],
  ['0', 'Sunday'],
] as const;

export function PeriodSection({ db }: { db: Database }) {
  const { t, messageOf, styles } = useDisplay();
  const [repository] = useState(() => createSettingsRepository(db));
  /** Null until loaded, so that saving cannot replace settings that were never shown. */
  const [saved, setSaved] = useState<PeriodRules | null>(null);
  const [monthStart, setMonthStart] = useState('');
  const [firstDay, setFirstDay] = useState('');
  /** Kept as it is and put into words when drawn, because the language can change on this screen. */
  const [result, setResult] = useState<{ error: unknown } | 'saved' | null>(null);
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
        if (active) setResult({ error });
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
      setResult('saved');
    } catch (error) {
      setResult({ error });
    } finally {
      saving.current = false;
    }
  }

  const current = (kind: PeriodKind, rules: PeriodRules) => periodContaining(toIsoDate(new Date()), kind, rules);

  return (
    <>
      <Text style={styles.heading}>{t('Periods')}</Text>
      <Text>{t('The month starts on day (1 to 31). A shorter month starts on its last day.')}</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel={t('Month start day')}
        keyboardType="number-pad"
        maxLength={2}
        value={monthStart}
        onChangeText={setMonthStart}
      />
      <Text>{t('The week starts on:')}</Text>
      <Options
        options={DAYS.map(([value, name]) => ({ value: value as string, label: t(name) }))}
        selected={firstDay}
        onSelect={(value) => setFirstDay(value)}
      />
      {result ? (
        <Text accessibilityRole="alert">{result === 'saved' ? t('Saved') : messageOf(result.error)}</Text>
      ) : null}
      <Button title={t('Save periods')} disabled={saved === null} onPress={() => void save()} />
      {saved ? (
        <>
          <Text>{t('This month: {from} to {to}', current('month', saved))}</Text>
          <Text>{t('This week: {from} to {to}', current('week', saved))}</Text>
        </>
      ) : null}
    </>
  );
}
