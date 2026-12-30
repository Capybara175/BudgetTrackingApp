import { useEffect, useState } from 'react';
import { AppState, View } from 'react-native';

import { toIsoDate } from '../domain/date.ts';
import { moveView, PERIOD_KINDS, periodContaining, type Period, type PeriodKind, type PeriodRules } from '../domain/period.ts';
import type { IsoDate } from '../domain/types.ts';
import { useDisplay } from './display.tsx';
import { Button } from './elements.tsx';
import { Options } from './shared.tsx';

export interface PeriodView {
  kind: PeriodKind | 'all';
  /** A date in the period shown, or null to follow today. It stays when the kind changes. */
  date: IsoDate | null;
}

/** The current date, also after the app has stayed in memory for days. */
export function useToday(): IsoDate {
  const [today, setToday] = useState(() => toIsoDate(new Date()));
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setToday(toIsoDate(new Date()));
    });
    return () => subscription.remove();
  }, []);
  return today;
}

/** Null for all dates. */
export const viewedPeriod = ({ kind, date }: PeriodView, today: IsoDate, rules: PeriodRules): Period | null =>
  kind === 'all' ? null : periodContaining(date ?? today, kind, rules);

const THIS_PERIOD = {
  week: 'This week',
  month: 'This month',
  quarter: 'This quarter',
  year: 'This year',
} as const satisfies Record<PeriodKind, string>;

interface Props {
  view: PeriodView;
  today: IsoDate;
  /** Null until loaded. */
  rules: PeriodRules | null;
  offersAll?: boolean;
  onChange(view: PeriodView): void;
}

export function PeriodPicker({ view, today, rules, offersAll = false, onChange }: Props) {
  const { t, styles } = useDisplay();
  const { kind, date } = view;
  const kinds = PERIOD_KINDS.map((value) => ({ value, label: t(value) }));

  const moveButton = (title: string, by: number) => (
    <Button
      title={title}
      disabled={rules === null}
      onPress={() => {
        if (rules && kind !== 'all') onChange({ kind, date: moveView(date ?? today, kind, rules, by, today) });
      }}
    />
  );

  return (
    <>
      <Options<PeriodView['kind']>
        options={offersAll ? [...kinds, { value: 'all', label: t('all dates') }] : kinds}
        selected={kind}
        onSelect={(value) => onChange({ kind: value, date })}
      />
      {kind === 'all' ? null : (
        <View style={styles.row}>
          {moveButton(t('‹ Earlier'), -1)}
          <Button title={t(THIS_PERIOD[kind])} disabled={date === null} onPress={() => onChange({ kind, date: null })} />
          {moveButton(t('Later ›'), 1)}
        </View>
      )}
    </>
  );
}
