import { useState } from 'react';
import { Alert } from 'react-native';

import type { Database } from '../db/database.ts';
import { toIsoDate } from '../domain/date.ts';
import type { Translate } from '../domain/translate.ts';
import { deleteExports, shareFile } from '../files/files.ts';
import { createBackupRepository } from '../repositories/backup.ts';
import { eraseAllData } from '../repositories/erase.ts';
import { useDisplay } from './display.tsx';
import { Button, Text } from './elements.tsx';

type Message = ((t: Translate) => string) | null;

interface Props {
  db: Database;
  /** Called just before erasing, so that nothing already read from a file can be saved into the emptied app. */
  onErasing(): void;
  /** Called once everything is erased. */
  onErased(): Promise<void>;
}

export function EraseSection({ db, onErasing, onErased }: Props) {
  const { t, messageOf, styles } = useDisplay();
  /** Put into words when drawn, because the action itself can change the language. */
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<Message>) {
    setBusy(true);
    setMessage(null);
    try {
      const result = await action();
      setMessage(() => result); // A plain function would be taken for a state update.
    } catch (error) {
      setMessage(() => () => messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  const backUp = () =>
    run(async () => {
      await shareFile('json', `budget-backup-${toIsoDate(new Date())}`, await createBackupRepository(db).create());
      // The share sheet does not say whether the file was really saved, so do not claim it.
      return (t) =>
        t('Nothing was erased. Check that the backup file is saved, then tap "Erase all data" again.');
    });

  const erase = () =>
    run(async () => {
      onErasing();
      await eraseAllData(db);
      await onErased();
      try {
        deleteExports();
      } catch {
        return (t) => t(
          'All data was erased, but a temporary copy of an exported file could not be. Reopen this screen to try again.',
        );
      }
      return (t) => t('All data was erased');
    });

  const confirmAgain = () =>
    Alert.alert(t('Erase everything now?'), t('This is the last step. Without a backup, your data cannot be recovered.'), [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Erase everything'), style: 'destructive', onPress: () => void erase() },
    ]);

  const confirm = () =>
    Alert.alert(t('Erase all data?'), t('Do you want to save a backup first?'), [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Back up first'), onPress: () => void backUp() },
      { text: t('Continue without backup'), style: 'destructive', onPress: confirmAgain },
    ]);

  return (
    <>
      <Text style={styles.heading}>{t('Erase all data')}</Text>
      <Text>
        {t(
          'Deletes all transactions, accounts, budgets, savings goals, recurring transactions, your own categories and your preferences. The app is then as it was when new. Files you saved or sent elsewhere are not deleted.',
        )}
      </Text>
      <Button title={t('Erase all data')} isDanger disabled={busy} onPress={confirm} />
      {message ? <Text accessibilityRole="alert">{message(t)}</Text> : null}
    </>
  );
}
