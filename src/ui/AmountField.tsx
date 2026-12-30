import { useState } from 'react';
import { Keyboard, Pressable, View } from 'react-native';

import { KEYPAD_ROWS, pressKey, type KeypadKey } from '../domain/keypad.ts';
import { useDisplay } from './display.tsx';
import { Button, Text } from './elements.tsx';

interface Props {
  value: string;
  currencyCode: string;
  startOpen: boolean;
  /** Receives a function, so that a fast second tap builds on the first. */
  onChange(change: (current: string) => string): void;
}

/** Has its own keypad because the phone's shows a comma in some regions, which amounts do not accept. */
export function AmountField({ value, currencyCode, startOpen, onChange }: Props) {
  const { t, tap, styles } = useDisplay();
  const [isOpen, setIsOpen] = useState(startOpen);
  const press = (key: KeypadKey) => onChange((current) => pressKey(current, key, currencyCode));

  return (
    <>
      <Pressable
        style={styles.input}
        accessibilityRole="button"
        accessibilityLabel={t('Amount: {amount}', { amount: value || t('none') })}
        accessibilityHint={t(isOpen ? 'Hides the keypad' : 'Shows the keypad')}
        onPress={() => {
          tap();
          Keyboard.dismiss();
          setIsOpen(!isOpen);
        }}
      >
        <Text style={value ? null : styles.placeholder}>{value || t('Amount, such as 120.50')}</Text>
      </Pressable>
      {isOpen ? (
        <View>
          {KEYPAD_ROWS.map((keys) => (
            <View key={keys[0]} style={styles.gridRow}>
              {keys.map((key) => (
                <View key={key} style={styles.grow}>
                  <Button
                    title={key === 'back' ? '⌫' : key}
                    accessibilityLabel={key === 'back' ? t('Delete last digit') : key === '.' ? t('Decimal point') : key}
                    onPress={() => press(key)}
                  />
                </View>
              ))}
            </View>
          ))}
          <View style={styles.gridRow}>
            <View style={styles.grow}>
              <Button title={t('Clear')} accessibilityLabel={t('Clear amount')} onPress={() => press('clear')} />
            </View>
            <View style={styles.grow}>
              <Button title={t('Done')} accessibilityLabel={t('Hide keypad')} onPress={() => setIsOpen(false)} />
            </View>
          </View>
        </View>
      ) : null}
    </>
  );
}
