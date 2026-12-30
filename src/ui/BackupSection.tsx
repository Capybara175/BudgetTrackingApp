import { useState } from 'react';
import { Alert } from 'react-native';

import type { Database } from '../db/database.ts';
import { toIsoDate } from '../domain/date.ts';
import type { Translate } from '../domain/translate.ts';
import { pickFile, shareFile } from '../files/files.ts';
import { createBackupRepository, type BackupPreview } from '../repositories/backup.ts';
import { createRecurringRepository } from '../repositories/recurring.ts';
import { useDisplay } from './display.tsx';
import { Button, Text } from './elements.tsx';

type Message = ((t: Translate) => string) | null;

interface Props {
  db: Database;
  /** Called after all data has been replaced. */
  onRestored(): Promise<void>;
}

export function BackupSection({ db, onRestored }: Props) {
  const { t, messageOf, styles } = useDisplay();
  const [repository] = useState(() => createBackupRepository(db));
  const [pending, setPending] = useState<{ text: string; preview: BackupPreview } | null>(null);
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

  const create = () =>
    run(async () => {
      await shareFile('json', `budget-backup-${toIsoDate(new Date())}`, await repository.create());
      return null;
    });

  const choose = () =>
    run(async () => {
      setPending(null);
      const bytes = await pickFile('json');
      if (bytes === null) return null;
      const text = new TextDecoder().decode(bytes);
      setPending({ text, preview: await repository.preview(text) });
      return null;
    });

  const restore = (text: string) =>
    run(async () => {
      await repository.restore(text);
      setPending(null);
      await onRestored();
      try {
        const added = await createRecurringRepository(db).addDue();
        return (t) =>
          added > 0
            ? t('Backup restored. Recurring transactions added since then: {count}', { count: added })
            : t('Backup restored');
      } catch {
        return (t) =>
          t('Backup restored, but due recurring transactions could not be added yet. Reopen the app to try again.');
      }
    });

  const confirmRestore = (text: string) =>
    Alert.alert(t('Replace everything in the app?'), t('All current data will be replaced. This cannot be undone.'), [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Replace'), style: 'destructive', onPress: () => void restore(text) },
    ]);

  return (
    <>
      <Text style={styles.heading}>{t('Full backup')}</Text>
      <Text>
        {t(
          'Saves everything in one file. Keep it somewhere safe outside this phone. It is not encrypted: anyone who has it can read it.',
        )}
      </Text>
      <Button title={t('Create backup')} disabled={busy} onPress={() => void create()} />
      <Button title={t('Choose backup to restore')} disabled={busy} onPress={() => void choose()} />
      {message ? <Text accessibilityRole="alert">{message(t)}</Text> : null}
      {pending ? (
        <>
          <Text style={styles.strong}>
            {t('Backup from {date}', { date: new Date(pending.preview.createdAt).toLocaleString() })}
          </Text>
          <Text>
            {t(
              'Transactions: {transactions}, accounts: {accounts}, categories: {categories}, recurring: {recurring}, savings goals: {goals}, budgets: {budgets}',
              pending.preview,
            )}
          </Text>
          <Text style={styles.problem}>
            {t('Restoring replaces everything in the app, including {count} transactions.', {
              count: pending.preview.replacedTransactions,
            })}
          </Text>
          <Button title={t('Restore')} isDanger disabled={busy} onPress={() => confirmRestore(pending.text)} />
          <Button title={t('Cancel restore')} disabled={busy} onPress={() => setPending(null)} />
        </>
      ) : null}
    </>
  );
}
