import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Alert, AppState, Button, StyleSheet, Text, View } from 'react-native';

import type { Database } from './src/db/database.ts';
import { getDatabase } from './src/db/open.ts';
import { createRecurringRepository } from './src/repositories/recurring.ts';
import { AccountsScreen } from './src/ui/AccountsScreen.tsx';
import { BudgetsScreen } from './src/ui/BudgetsScreen.tsx';
import { CategoriesScreen } from './src/ui/CategoriesScreen.tsx';
import { DataScreen } from './src/ui/DataScreen.tsx';
import { PreferencesScreen } from './src/ui/PreferencesScreen.tsx';
import { RecurringScreen } from './src/ui/RecurringScreen.tsx';
import { SavingsScreen } from './src/ui/SavingsScreen.tsx';
import { messageOf } from './src/ui/shared.tsx';
import { TransactionsScreen } from './src/ui/TransactionsScreen.tsx';

/** Only the chosen screen is mounted, so each one reads fresh data when it is opened. */
const SCREENS = {
  Transactions: TransactionsScreen,
  Categories: CategoriesScreen,
  Accounts: AccountsScreen,
  Budgets: BudgetsScreen,
  Savings: SavingsScreen,
  Recurring: RecurringScreen,
  Data: DataScreen,
  Preferences: PreferencesScreen,
};
type ScreenName = keyof typeof SCREENS;
const SCREEN_NAMES = Object.keys(SCREENS) as ScreenName[];

export default function App() {
  const [db, setDb] = useState<Database | null>(null);
  const [screenName, setScreenName] = useState<ScreenName>('Transactions');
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

  const Screen = SCREENS[screenName];
  return (
    <View style={styles.container}>
      <View style={styles.tabs}>
        {SCREEN_NAMES.map((name) => (
          <Button key={name} title={name} disabled={name === screenName} onPress={() => setScreenName(name)} />
        ))}
      </View>
      {db ? <Screen db={db} revision={revision} /> : <Text style={styles.status}>{status}</Text>}
      <StatusBar style="dark" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-around', paddingTop: 60, paddingBottom: 8 },
  status: { margin: 24 },
});
