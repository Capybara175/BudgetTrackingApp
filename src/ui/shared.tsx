import { View } from 'react-native';

import type { Database } from '../db/database.ts';
import { useDisplay } from './display.tsx';
import { Button, Text } from './elements.tsx';

export interface ScreenProps {
  db: Database;
  /** Changes when transactions were added in the background, so that the screen reads them. */
  revision: number;
}

interface OptionsProps<Value> {
  options: readonly { value: Value; label: string }[];
  selected: Value;
  onSelect(value: Value): void;
}

/** A row of buttons of which one is ticked. */
export function Options<Value extends string | null | undefined>({ options, selected, onSelect }: OptionsProps<Value>) {
  const { styles } = useDisplay();
  return (
    <View style={styles.row}>
      {options.map(({ value, label }) => (
        <Button
          key={value ?? 'none'}
          title={value === selected ? `✓ ${label}` : label}
          onPress={() => onSelect(value)}
        />
      ))}
    </View>
  );
}

/** For a setting that is on or off. */
export function YesOrNo({ value, onChange }: { value: boolean; onChange(value: boolean): void }) {
  const { t } = useDisplay();
  return (
    <Options<'yes' | 'no'>
      options={[
        { value: 'yes', label: t('yes') },
        { value: 'no', label: t('no') },
      ]}
      selected={value ? 'yes' : 'no'}
      onSelect={(chosen) => onChange(chosen === 'yes')}
    />
  );
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;

/** Heads the columns of a calendar. */
export function WeekdayNames({ firstDayOfWeek }: { firstDayOfWeek: number }) {
  const { t, styles } = useDisplay();
  return (
    <View style={styles.gridRow}>
      {[...WEEKDAYS.slice(firstDayOfWeek), ...WEEKDAYS.slice(0, firstDayOfWeek)].map((name) => (
        <Text key={name} style={styles.gridText}>
          {t(name)}
        </Text>
      ))}
    </View>
  );
}
