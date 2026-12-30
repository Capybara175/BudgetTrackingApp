import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Alert, AppState, BackHandler, StyleSheet, Text as PlainText, useColorScheme, View } from 'react-native';

import type { Database } from './src/db/database.ts';
import { getDatabase } from './src/db/open.ts';
import { translator } from './src/domain/translate.ts';
import type { Settings } from './src/domain/types.ts';
import { refreshReminders } from './src/reminders/reminders.ts';
import { createRecurringRepository } from './src/repositories/recurring.ts';
import { createSettingsRepository } from './src/repositories/settings.ts';
import { AccountsScreen } from './src/ui/AccountsScreen.tsx';
import { AnalyticsScreen } from './src/ui/AnalyticsScreen.tsx';
import { BudgetsScreen } from './src/ui/BudgetsScreen.tsx';
import { CategoriesScreen } from './src/ui/CategoriesScreen.tsx';
import { DataScreen } from './src/ui/DataScreen.tsx';
import { DisplayProvider, useDisplay } from './src/ui/display.tsx';
import { Button, Text } from './src/ui/elements.tsx';
import { PreferencesScreen } from './src/ui/PreferencesScreen.tsx';
import { RecurringScreen } from './src/ui/RecurringScreen.tsx';
import { SavingsScreen } from './src/ui/SavingsScreen.tsx';
import { SummaryScreen } from './src/ui/SummaryScreen.tsx';
import { themeFor } from './src/ui/theme.ts';
import { TransactionsScreen } from './src/ui/TransactionsScreen.tsx';

/** Only the open page is mounted, so each one reads fresh data when it is opened. */
const SCREENS = {
  Activity: TransactionsScreen,
  Summary: SummaryScreen,
  Budget: BudgetsScreen,
  Analytics: AnalyticsScreen,
  Accounts: AccountsScreen,
  /** Has only links to its subpages. */
  Settings: null,
  Recurring: RecurringScreen,
  Savings: SavingsScreen,
  Categories: CategoriesScreen,
  Preferences: PreferencesScreen,
  Data: DataScreen,
};
type Page = keyof typeof SCREENS;

/** The pages in the row at the top. */
const SECTIONS: Page[] = ['Activity', 'Summary', 'Budget', 'Analytics', 'Accounts'];

/** The pages opened from another one. */
const SUBPAGES: Partial<Record<Page, Page[]>> = {
  Activity: ['Recurring'],
  Accounts: ['Savings'],
  Settings: ['Categories', 'Preferences', 'Data'],
};

const parentOf = (page: Page) =>
  (Object.keys(SUBPAGES) as Page[]).find((candidate) => SUBPAGES[candidate]?.includes(page));

interface Opened {
  db: Database;
  settings: Settings;
}

async function openApp(): Promise<Opened> {
  const db = await getDatabase();
  return { db, settings: await createSettingsRepository(db).get() };
}

export default function App() {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const { colors } = themeFor(useColorScheme() === 'dark');

  useEffect(() => {
    let active = true;
    openApp().then(
      (result) => {
        if (active) setOpened(result);
      },
      (error: unknown) => {
        if (active) setFailure(error);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  if (opened) {
    return (
      <DisplayProvider db={opened.db} initial={opened.settings}>
        <Pages db={opened.db} />
      </DisplayProvider>
    );
  }
  // In English, because the chosen language is in the database.
  const t = translator('en');
  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <PlainText style={[styles.status, { color: colors.text }]}>
        {failure === null
          ? t('Opening database…')
          : t('Database failed to open: {problem}', {
              problem: failure instanceof Error ? failure.message : t('Something went wrong'),
            })}
      </PlainText>
    </View>
  );
}

function Pages({ db }: { db: Database }) {
  const { t, messageOf, settings, colors, isDark, update } = useDisplay();
  const [page, setPage] = useState<Page>('Activity');
  /** Increased when recurring transactions were added, so that the open screen reads them. */
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    const addDue = () =>
      createRecurringRepository(db)
        .addDue()
        .then(
          (added) => {
            if (active && added > 0) setRevision((current) => current + 1);
          },
          (error: unknown) => Alert.alert(t('Recurring transactions could not be added'), messageOf(error)),
        )
        // Plans further ahead, and also runs when the language changes, because this effect uses it.
        .then(() => refreshReminders(db));
    void addDue();
    // The app can stay in memory for days, so check again whenever it returns to the front.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void addDue();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [db, t, messageOf]);

  const parent = parentOf(page);

  useEffect(() => {
    if (!parent) return;
    // Android's back button returns from a subpage instead of closing the app.
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setPage(parent);
      return true;
    });
    return () => subscription.remove();
  }, [parent]);

  const Screen = SCREENS[page];
  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={styles.top}>
        <Text style={styles.title} accessibilityRole="header">
          {t(page)}
        </Text>
        <View style={styles.links}>
          <Button
            title={t(settings.hidesAmounts ? 'Show amounts' : 'Hide amounts')}
            onPress={() => void update({ hidesAmounts: !settings.hidesAmounts })}
          />
          <Button title={t('Settings')} disabled={page === 'Settings'} onPress={() => setPage('Settings')} />
        </View>
      </View>
      <View style={styles.links}>
        {SECTIONS.map((name) => (
          <Button key={name} title={t(name)} disabled={name === page} onPress={() => setPage(name)} />
        ))}
      </View>
      <View style={styles.links}>
        {parent ? <Button title={t('‹ Back to {page}', { page: t(parent) })} onPress={() => setPage(parent)} /> : null}
        {SUBPAGES[page]?.map((name) => (
          <Button key={name} title={`${t(name)} ›`} onPress={() => setPage(name)} />
        ))}
      </View>
      {Screen ? <Screen db={db} revision={revision} /> : null}
      <StatusBar style={isDark ? 'light' : 'dark'} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  top: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 60,
    paddingHorizontal: 20,
  },
  title: { fontSize: 22, fontWeight: '600' },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-around' },
  status: { marginTop: 60, marginHorizontal: 24 },
});
