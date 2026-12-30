import { useState } from 'react';
import { Alert, Button, Text } from 'react-native';

import type { Database } from '../db/database.ts';
import { toIsoDate } from '../domain/date.ts';
import { deleteExports, shareFile } from '../files/files.ts';
import { createBackupRepository } from '../repositories/backup.ts';
import { eraseAllData } from '../repositories/erase.ts';
import { messageOf, styles } from './shared.tsx';

interface Props {
  db: Database;
  /** Called just before erasing, so that nothing already read from a file can be saved into the emptied app. */
  onErasing(): void;
}

export function EraseSection({ db, onErasing }: Props) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setMessage('');
    try {
      setMessage(await action());
    } catch (error) {
      setMessage(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  const backUp = () =>
    run(async () => {
      await shareFile('json', `budget-backup-${toIsoDate(new Date())}`, await createBackupRepository(db).create());
      // The share sheet does not say whether the file was really saved, so do not claim it.
      return 'Nothing was erased. Check that the backup file is saved, then tap "Erase all data" again.';
    });

  const erase = () =>
    run(async () => {
      onErasing();
      await eraseAllData(db);
      try {
        deleteExports();
      } catch {
        return 'All data was erased, but a temporary copy of an exported file could not be. Reopen this screen to try again.';
      }
      return 'All data was erased';
    });

  const confirmAgain = () =>
    Alert.alert('Erase everything now?', 'This is the last step. Without a backup, your data cannot be recovered.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Erase everything', style: 'destructive', onPress: () => void erase() },
    ]);

  const confirm = () =>
    Alert.alert('Erase all data?', 'Do you want to save a backup first?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Back up first', onPress: () => void backUp() },
      { text: 'Continue without backup', style: 'destructive', onPress: confirmAgain },
    ]);

  return (
    <>
      <Text style={styles.heading}>Erase all data</Text>
      <Text>
        Deletes all transactions, accounts, budgets, savings goals, recurring transactions, your own categories and your
        preferences. The app is then as it was when new. Files you saved or sent elsewhere are not deleted.
      </Text>
      <Button title="Erase all data" color="#b00020" disabled={busy} onPress={confirm} />
      {message ? <Text accessibilityRole="alert">{message}</Text> : null}
    </>
  );
}
