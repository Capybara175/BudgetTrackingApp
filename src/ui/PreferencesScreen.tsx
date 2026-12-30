import { ScrollView } from 'react-native';

import { displayAmount } from '../domain/display.ts';
import { APPEARANCES, NUMBER_FORMATS, type DisplaySettings, type Language } from '../domain/types.ts';
import { useDisplay } from './display.tsx';
import { Text } from './elements.tsx';
import { PeriodSection } from './PeriodSection.tsx';
import { Options, type ScreenProps } from './shared.tsx';

const APPEARANCE_LABELS = { system: 'same as phone', light: 'light', dark: 'dark' } as const;

/** Display settings apply as soon as they are tapped. */
export function PreferencesScreen({ db }: ScreenProps) {
  const { t, settings, styles, update } = useDisplay();
  const example = (numberFormat: DisplaySettings['numberFormat']) =>
    displayAmount(123_450, 'PHP', { ...settings, numberFormat, hidesAmounts: false });

  const yesOrNo = (setting: 'hidesZeroDecimals' | 'hidesAmounts' | 'usesHaptics') => (
    <Options<'yes' | 'no'>
      options={[
        { value: 'yes', label: t('yes') },
        { value: 'no', label: t('no') },
      ]}
      selected={settings[setting] ? 'yes' : 'no'}
      onSelect={(value) => void update({ [setting]: value === 'yes' })}
    />
  );

  return (
    <ScrollView
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <Text style={styles.heading}>{t('Language')}</Text>
      <Options<Language>
        options={[
          { value: 'en', label: t('English') },
          { value: 'fil', label: t('Filipino') },
        ]}
        selected={settings.language}
        onSelect={(language) => void update({ language })}
      />
      <Text>{t('Names of categories stay as they are. You can rename them under Categories.')}</Text>

      <Text style={styles.heading}>{t('Amounts')}</Text>
      <Options<DisplaySettings['numberFormat']>
        options={NUMBER_FORMATS.map((value) => ({ value, label: example(value) }))}
        selected={settings.numberFormat}
        onSelect={(numberFormat) => void update({ numberFormat })}
      />
      <Text>
        {t('This changes only how amounts are shown. When you type an amount, always use a point for the decimals.')}
      </Text>
      <Text>{t('Hide decimals that are zero:')}</Text>
      {yesOrNo('hidesZeroDecimals')}
      <Text>{t('Hide amounts on all screens:')}</Text>
      {yesOrNo('hidesAmounts')}
      <Text>{t('Charts and percentages stay visible, and so do amounts in a form you fill in.')}</Text>

      <Text style={styles.heading}>{t('Appearance')}</Text>
      <Options<DisplaySettings['appearance']>
        options={APPEARANCES.map((value) => ({ value, label: t(APPEARANCE_LABELS[value]) }))}
        selected={settings.appearance}
        onSelect={(appearance) => void update({ appearance })}
      />
      <Text>{t('Vibrate when a button is tapped:')}</Text>
      {yesOrNo('usesHaptics')}

      <PeriodSection db={db} />
    </ScrollView>
  );
}
