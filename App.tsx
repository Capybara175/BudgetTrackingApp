import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { Database } from './src/db/database.ts';
import { getDatabase } from './src/db/open.ts';
import { TransactionsScreen } from './src/ui/TransactionsScreen.tsx';

export default function App() {
  const [db, setDb] = useState<Database | null>(null);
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

  return (
    <View style={styles.container}>
      {db ? <TransactionsScreen db={db} /> : <Text style={styles.status}>{status}</Text>}
      <StatusBar style="dark" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  status: { margin: 24, marginTop: 80 },
});
