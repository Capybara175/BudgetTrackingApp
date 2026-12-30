import { useState } from 'react';
import { Alert, Button, Text } from 'react-native';

import type { Database } from '../db/database.ts';
import { toIsoDate } from '../domain/date.ts';
import { pickFile, shareFile } from '../files/files.ts';
import { createBackupRepository, type BackupPreview } from '../repositories/backup.ts';
import { createRecurringRepository } from '../repositories/recurring.ts';
import { messageOf, styles } from './shared.tsx';

interface Props {
  db: Database;
  /** Called after all data has been replaced. */
  onRestored(): void;
}

export function BackupSection({ db, onRestored }: Props) {
  const [repository] = useState(() => createBackupRepository(db));
  const [pending, setPending] = useState<{ text: string; preview: BackupPreview } | null>(null);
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

  const create = () =>
    run(async () => {
      await shareFile('json', `budget-backup-${toIsoDate(new Date())}`, await repository.create());
      return '';
    });

  const choose = () =>
    run(async () => {
      setPending(null);
      const bytes = await pickFile('json');
      if (bytes === null) return '';
      const text = new TextDecoder().decode(bytes);
      setPending({ text, preview: await repository.preview(text) });
      return '';
    });

  const restore = (text: string) =>
    run(async () => {
      await repository.restore(text);
      setPending(null);
      onRestored();
      try {
        const added = await createRecurringRepository(db).addDue();
        return added > 0 ? `Backup restored. Recurring transactions added since then: ${added}` : 'Backup restored';
      } catch {
        return 'Backup restored, but due recurring transactions could not be added yet. Reopen the app to try again.';
      }
    });

  const confirmRestore = (text: string) =>
    Alert.alert('Replace everything in the app?', 'All current data will be replaced. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Replace', style: 'destructive', onPress: () => void restore(text) },
    ]);

  return (
    <>
      <Text style={styles.heading}>Full backup</Text>
      <Text>
        Saves everything in one file. Keep it somewhere safe outside this phone. It is not encrypted: anyone who has it
        can read it.
      </Text>
      <Button title="Create backup" disabled={busy} onPress={() => void create()} />
      <Button title="Choose backup to restore" disabled={busy} onPress={() => void choose()} />
      {message ? <Text accessibilityRole="alert">{message}</Text> : null}
      {pending ? (
        <>
          <Text style={styles.strong}>Backup from {new Date(pending.preview.createdAt).toLocaleString()}</Text>
          <Text>
            Transactions: {pending.preview.transactions}, accounts: {pending.preview.accounts}, categories:{' '}
            {pending.preview.categories}, recurring: {pending.preview.recurring}, savings goals: {pending.preview.goals},
            budgets: {pending.preview.budgets}
          </Text>
          <Text style={styles.problem}>
            Restoring replaces everything in the app, including {pending.preview.replacedTransactions} transactions.
          </Text>
          <Button title="Restore" color="#b00020" disabled={busy} onPress={() => confirmRestore(pending.text)} />
          <Button title="Cancel restore" disabled={busy} onPress={() => setPending(null)} />
        </>
      ) : null}
    </>
  );
}
