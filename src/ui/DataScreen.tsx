import { useEffect, useState } from 'react';
import { ScrollView } from 'react-native';

import { decodeCsv } from '../domain/csv.ts';
import { toIsoDate } from '../domain/date.ts';
import { deleteExports, pickFile, shareFile } from '../files/files.ts';
import { createCsvRepository, type ImportPreview } from '../repositories/csv.ts';
import { BackupSection } from './BackupSection.tsx';
import { useDisplay } from './display.tsx';
import { Button, Text } from './elements.tsx';
import { EraseSection } from './EraseSection.tsx';
import { type ScreenProps } from './shared.tsx';

const MAX_PROBLEMS_SHOWN = 20;

export function DataScreen({ db }: ScreenProps) {
  const { t, messageOf, reload, styles } = useDisplay();
  const [repository] = useState(() => createCsvRepository(db));
  const [pending, setPending] = useState<{ text: string; preview: ImportPreview } | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  /** Increased when erasing, to start the backup section again without what it had read. */
  const [erasures, setErasures] = useState(0);

  useEffect(() => {
    try {
      deleteExports();
    } catch {
      // Only housekeeping: the system also clears this folder, and the next export tries again.
    }
  }, []);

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

  const exportFile = () =>
    run(async () => {
      const { text, count } = await repository.exportAll();
      if (count === 0) return t('There are no transactions to export');
      await shareFile('csv', `budget-${toIsoDate(new Date())}`, text);
      return '';
    });

  const chooseFile = () =>
    run(async () => {
      setPending(null);
      const bytes = await pickFile('csv');
      if (bytes === null) return '';
      const text = decodeCsv(bytes);
      setPending({ text, preview: await repository.preview(text) });
      return '';
    });

  const importFile = (text: string) =>
    run(async () => {
      const { newTransactions } = await repository.import(text);
      setPending(null);
      return t('Transactions imported: {count}', { count: newTransactions });
    });

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <BackupSection
        key={erasures}
        db={db}
        onRestored={() => {
          // An open import preview was worked out from the data that has just been replaced.
          setPending(null);
          setMessage('');
          return reload();
        }}
      />

      <Text style={styles.heading}>{t('Export to a spreadsheet')}</Text>
      <Text>
        {t(
          'Saves all transactions as a CSV file. The file is not encrypted: anyone who has it can read it. It leaves out opening balances, recurring transactions, savings goals and budgets.',
        )}
      </Text>
      <Button title={t('Export CSV')} disabled={busy} onPress={() => void exportFile()} />

      <Text style={styles.heading}>{t('Import from a spreadsheet')}</Text>
      <Text>
        {t(
          'Needs the columns date (YYYY-MM-DD), type, amount, currency and category. Account and note are optional. You can check the result before anything is saved.',
        )}
      </Text>
      <Button title={t('Choose CSV file')} disabled={busy} onPress={() => void chooseFile()} />
      {message ? <Text accessibilityRole="alert">{message}</Text> : null}
      {pending ? (
        <>
          <PreviewSummary preview={pending.preview} />
          {pending.preview.problems.length === 0 && pending.preview.newTransactions > 0 ? (
            <Button title={t('Import')} disabled={busy} onPress={() => void importFile(pending.text)} />
          ) : null}
          <Button title={t('Cancel')} disabled={busy} onPress={() => setPending(null)} />
        </>
      ) : null}

      <EraseSection
        db={db}
        onErasing={() => {
          setPending(null);
          setMessage('');
          setErasures((current) => current + 1);
        }}
        onErased={reload}
      />
    </ScrollView>
  );
}

function PreviewSummary({ preview }: { preview: ImportPreview }) {
  const { t, messageOf, styles } = useDisplay();
  const { newTransactions, duplicates, newCategories, newAccounts, problems } = preview;
  if (problems.length > 0) {
    return (
      <>
        <Text style={styles.problem}>
          {t('Nothing can be imported until these rows are fixed (row 1 is the header):')}
        </Text>
        {problems.slice(0, MAX_PROBLEMS_SHOWN).map(({ row, message }, index) => (
          <Text key={index} style={styles.problem}>
            {t('Row {row}: {message}', { row, message: messageOf(message) })}
          </Text>
        ))}
        {problems.length > MAX_PROBLEMS_SHOWN ? (
          <Text style={styles.problem}>{t('and {count} more', { count: problems.length - MAX_PROBLEMS_SHOWN })}</Text>
        ) : null}
      </>
    );
  }
  return (
    <>
      <Text style={styles.strong}>{t('New transactions: {count}', { count: newTransactions })}</Text>
      <Text>{t('Already in the app, skipped: {count}', { count: duplicates })}</Text>
      {newCategories.length > 0 ? (
        <Text>
          {t('New categories: {names}', {
            names: newCategories.map(({ name, type }) => `${name} (${t(type)})`).join(', '),
          })}
        </Text>
      ) : null}
      {newAccounts.length > 0 ? (
        <Text>
          {t('New accounts, with a zero opening balance: {names}', {
            names: newAccounts.map(({ name, currencyCode }) => `${name} (${currencyCode})`).join(', '),
          })}
        </Text>
      ) : null}
    </>
  );
}
