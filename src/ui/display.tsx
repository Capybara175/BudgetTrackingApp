import { selectionAsync } from 'expo-haptics';
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, Appearance, useColorScheme } from 'react-native';

import type { Database } from '../db/database.ts';
import { displayAmount } from '../domain/display.ts';
import type { TransactionFilter } from '../domain/transaction-filter.ts';
import { translateError, translator, type PlainText } from '../domain/translate.ts';
import { LANGUAGES, type DisplaySettings, type Frequency, type Language } from '../domain/types.ts';
import { refreshReminders } from '../reminders/reminders.ts';
import { createSettingsRepository } from '../repositories/settings.ts';
import { themeFor } from './theme.ts';

/** Everything a screen says, in one language. */
function createTexts(language: Language) {
  const t = translator(language);

  /** For an error, or for the message of one. */
  const messageOf = (problem: unknown) => {
    const message = problem instanceof Error ? problem.message : problem;
    return typeof message === 'string' ? translateError(message, language) : t('Something went wrong');
  };

  return {
    t,
    messageOf,
    /** Label for something that past transactions may still refer to. */
    labelOf: ({ name, isArchived }: { name: string; isArchived: boolean }) =>
      isArchived ? t('{name} (archived)', { name }) : name,
    frequencyLabel: (frequency: Frequency) => t(frequency === 'workday' ? 'every work day' : frequency),
    /** The dates that a filter covers. */
    periodLabel: ({ from, to }: TransactionFilter): string => {
      if (from && to) return t('{from} to {to}', { from, to });
      if (from) return t('from {from}', { from });
      return to ? t('until {to}', { to }) : t('all dates');
    },
    /** For actions on a list item: a message beside the form could be scrolled out of sight. */
    alertProblem: (error: unknown) => Alert.alert(t('That did not work'), messageOf(error)),
    confirmDelete: (what: PlainText, onConfirm: () => void, explanation: PlainText = 'This cannot be undone.') =>
      Alert.alert(t('Delete {what}?', { what: t(what) }), t(explanation), [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Delete'), style: 'destructive', onPress: onConfirm },
      ]),
  };
}

/** Made once per language, so that effects using these functions do not run again without a reason. */
const TEXTS = Object.fromEntries(LANGUAGES.map((language) => [language, createTexts(language)])) as Record<
  Language,
  ReturnType<typeof createTexts>
>;

function useDisplayValue(db: Database, initial: DisplaySettings) {
  const [settings, setSettings] = useState(initial);
  const { language, appearance, usesHaptics } = settings;
  const texts = TEXTS[language];
  const systemScheme = useColorScheme();
  const theme = themeFor((appearance === 'system' ? systemScheme : appearance) === 'dark');

  useEffect(() => {
    // Also for what the system draws: alerts, the keyboard and the share sheet.
    Appearance.setColorScheme(appearance === 'system' ? 'auto' : appearance);
  }, [appearance]);

  /** An amount without its currency, as the user wants to see amounts. Never use it to fill in a field. */
  const money = useCallback((minor: number, currencyCode: string) => displayAmount(minor, currencyCode, settings), [settings]);

  const tap = useCallback(() => {
    // Not every phone can vibrate, and that is no reason to interrupt.
    if (usesHaptics) selectionAsync().catch(() => undefined);
  }, [usesHaptics]);

  /** Applies a change only once it is saved, so that what is shown is what the app will remember. */
  const update = useCallback(
    async (changes: Partial<DisplaySettings>) => {
      try {
        await createSettingsRepository(db).setDisplay(changes);
        setSettings((current) => ({ ...current, ...changes }));
      } catch (error) {
        texts.alertProblem(error);
      }
    },
    [db, texts],
  );

  /** For after all data was replaced or erased. */
  const reload = useCallback(async () => {
    try {
      setSettings(await createSettingsRepository(db).get());
    } catch (error) {
      texts.alertProblem(error);
    }
    refreshReminders(db);
  }, [db, texts]);

  return useMemo(
    () => ({ ...texts, ...theme, settings, money, tap, update, reload }),
    [texts, theme, settings, money, tap, update, reload],
  );
}

const DisplayContext = createContext<ReturnType<typeof useDisplayValue> | null>(null);

interface ProviderProps {
  db: Database;
  /** Read before anything is drawn, so that hidden amounts never appear for a moment. */
  initial: DisplaySettings;
  children: ReactNode;
}

export function DisplayProvider({ db, initial, children }: ProviderProps) {
  return <DisplayContext value={useDisplayValue(db, initial)}>{children}</DisplayContext>;
}

/** Language, amounts, colors and vibration, as set under Preferences. */
export function useDisplay() {
  const display = use(DisplayContext);
  if (!display) throw new Error('DisplayProvider is missing');
  return display;
}
