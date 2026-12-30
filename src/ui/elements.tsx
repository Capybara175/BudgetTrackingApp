import type { ComponentProps } from 'react';
import { Button as NativeButton, Text as NativeText, TextInput as NativeTextInput, View } from 'react-native';

import { useDisplay } from './display.tsx';

/** React Native's own elements, following the appearance and vibration settings. Screens use only these. */
export function Text({ style, ...props }: ComponentProps<typeof NativeText>) {
  const { colors } = useDisplay();
  return <NativeText {...props} style={[{ color: colors.text }, style]} />;
}

export function TextInput(props: ComponentProps<typeof NativeTextInput>) {
  const { colors, isDark } = useDisplay();
  return (
    <NativeTextInput
      placeholderTextColor={colors.placeholder}
      keyboardAppearance={isDark ? 'dark' : 'light'}
      {...props}
    />
  );
}

interface ButtonProps extends Omit<ComponentProps<typeof NativeButton>, 'color' | 'onPress'> {
  /** For what deletes or replaces something. */
  isDanger?: boolean;
  onPress(): void;
}

export function Button({ isDanger = false, onPress, ...props }: ButtonProps) {
  const { colors, isDark, tap } = useDisplay();
  const button = (
    <NativeButton
      {...props}
      color={isDanger ? colors.dangerButton : colors.button}
      onPress={() => {
        tap();
        onPress();
      }}
    />
  );
  // A disabled button is light gray, which stands out on a dark background instead of fading.
  return isDark ? <View style={{ opacity: props.disabled ? 0.4 : 1 }}>{button}</View> : button;
}
