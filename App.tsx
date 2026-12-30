import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Button, StyleSheet, Text, View } from 'react-native';

import type { Database } from './src/db/database.ts';
import { getDatabase } from './src/db/open.ts';
import { AccountsScreen } from './src/ui/AccountsScreen.tsx';
import { CategoriesScreen } from './src/ui/CategoriesScreen.tsx';
import { TransactionsScreen } from './src/ui/TransactionsScreen.tsx';

/** Only the chosen screen is mounted, so each one reads fresh data when it is opened. */
const SCREENS = { Transactions: TransactionsScreen, Categories: CategoriesScreen, Accounts: AccountsScreen };
type ScreenName = keyof typeof SCREENS;
const SCREEN_NAMES = Object.keys(SCREENS) as ScreenName[];

export default function App() {
  const [db, setDb] = useState<Database | null>(null);
  const [screenName, setScreenName] = useState<ScreenName>('Transactions');
  const [status, setStatus] = useState('Opening database…');

  useEffect(() => {
    let active = true;
    getDatabase().then(
      (opened) => {
        if (active) setDb(opened);
      },
      (error: unknown) => {
        if (active) setStatus(`Database failed to open: ${error instanceof Error ? error.message : 'unknown error'}`);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const Screen = SCREENS[screenName];
  return (
    <View style={styles.container}>
      <View style={styles.tabs}>
        {SCREEN_NAMES.map((name) => (
          <Button key={name} title={name} disabled={name === screenName} onPress={() => setScreenName(name)} />
        ))}
      </View>
      {db ? <Screen db={db} /> : <Text style={styles.status}>{status}</Text>}
      <StatusBar style="dark" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  tabs: { flexDirection: 'row', justifyContent: 'space-around', paddingTop: 60, paddingBottom: 8 },
  status: { margin: 24 },
});
