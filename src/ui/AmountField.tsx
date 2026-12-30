import { useState } from 'react';
import { Button, Keyboard, Pressable, Text, View } from 'react-native';

import { KEYPAD_ROWS, pressKey, type KeypadKey } from '../domain/keypad.ts';
import { styles } from './shared.tsx';

interface Props {
  value: string;
  currencyCode: string;
  startOpen: boolean;
  /** Receives a function, so that a fast second tap builds on the first. */
  onChange(change: (current: string) => string): void;
}

/** Has its own keypad because the phone's shows a comma in some regions, which amounts do not accept. */
export function AmountField({ value, currencyCode, startOpen, onChange }: Props) {
  const [isOpen, setIsOpen] = useState(startOpen);
  const press = (key: KeypadKey) => onChange((current) => pressKey(current, key, currencyCode));

  return (
    <>
      <Pressable
        style={styles.input}
        accessibilityRole="button"
        accessibilityLabel={`Amount: ${value || 'none'}`}
        accessibilityHint={isOpen ? 'Hides the keypad' : 'Shows the keypad'}
        onPress={() => {
          Keyboard.dismiss();
          setIsOpen(!isOpen);
        }}
      >
        <Text style={value ? null : styles.placeholder}>{value || 'Amount, such as 120.50'}</Text>
      </Pressable>
      {isOpen ? (
        <View>
          {KEYPAD_ROWS.map((keys) => (
            <View key={keys[0]} style={styles.gridRow}>
              {keys.map((key) => (
                <View key={key} style={styles.grow}>
                  <Button
                    title={key === 'back' ? '⌫' : key}
                    accessibilityLabel={key === 'back' ? 'Delete last digit' : key === '.' ? 'Decimal point' : key}
                    onPress={() => press(key)}
                  />
                </View>
              ))}
            </View>
          ))}
          <View style={styles.gridRow}>
            <View style={styles.grow}>
              <Button title="Clear" accessibilityLabel="Clear amount" onPress={() => press('clear')} />
            </View>
            <View style={styles.grow}>
              <Button title="Done" accessibilityLabel="Hide keypad" onPress={() => setIsOpen(false)} />
            </View>
          </View>
        </View>
      ) : null}
    </>
  );
}
