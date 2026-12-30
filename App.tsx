import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Alert, AppState, BackHandler, Button, StyleSheet, Text, View } from 'react-native';

import type { Database } from './src/db/database.ts';
import { getDatabase } from './src/db/open.ts';
import { createRecurringRepository } from './src/repositories/recurring.ts';
import { AccountsScreen } from './src/ui/AccountsScreen.tsx';
import { AnalyticsScreen } from './src/ui/AnalyticsScreen.tsx';
import { BudgetsScreen } from './src/ui/BudgetsScreen.tsx';
import { CategoriesScreen } from './src/ui/CategoriesScreen.tsx';
import { DataScreen } from './src/ui/DataScreen.tsx';
import { PreferencesScreen } from './src/ui/PreferencesScreen.tsx';
import { RecurringScreen } from './src/ui/RecurringScreen.tsx';
import { SavingsScreen } from './src/ui/SavingsScreen.tsx';
import { messageOf } from './src/ui/shared.tsx';
import { SummaryScreen } from './src/ui/SummaryScreen.tsx';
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

export default function App() {
  const [db, setDb] = useState<Database | null>(null);
  const [page, setPage] = useState<Page>('Activity');
  const [status, setStatus] = useState('Opening database…');
  /** Increased when recurring transactions were added, so that the open screen reads them. */
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    getDatabase().then(
      (opened) => {
        if (active) setDb(opened);
      },
      (error: unknown) => {
        if (active) setStatus(`Database failed to open: ${messageOf(error)}`);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!db) return;
    let active = true;
    const addDue = () =>
      createRecurringRepository(db)
        .addDue()
        .then(
          (added) => {
            if (active && added > 0) setRevision((current) => current + 1);
          },
          (error: unknown) => Alert.alert('Recurring transactions could not be added', messageOf(error)),
        );
    void addDue();
    // The app can stay in memory for days, so check again whenever it returns to the front.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void addDue();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [db]);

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
    <View style={styles.container}>
      <View style={styles.top}>
        <Text style={styles.title} accessibilityRole="header">
          {page}
        </Text>
        <Button title="Settings" disabled={page === 'Settings'} onPress={() => setPage('Settings')} />
      </View>
      <View style={styles.links}>
        {SECTIONS.map((name) => (
          <Button key={name} title={name} disabled={name === page} onPress={() => setPage(name)} />
        ))}
      </View>
      <View style={styles.links}>
        {parent ? <Button title={`‹ Back to ${parent}`} onPress={() => setPage(parent)} /> : null}
        {SUBPAGES[page]?.map((name) => (
          <Button key={name} title={`${name} ›`} onPress={() => setPage(name)} />
        ))}
      </View>
      {!db ? <Text style={styles.status}>{status}</Text> : Screen ? <Screen db={db} revision={revision} /> : null}
      <StatusBar style="dark" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 60,
    paddingHorizontal: 20,
  },
  title: { fontSize: 22, fontWeight: '600' },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-around' },
  status: { margin: 24 },
});
