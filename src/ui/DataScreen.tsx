import { useEffect, useState } from 'react';
import { Button, ScrollView, Text } from 'react-native';

import { decodeCsv } from '../domain/csv.ts';
import { toIsoDate } from '../domain/date.ts';
import { deleteExports, pickFile, shareFile } from '../files/files.ts';
import { createCsvRepository, type ImportPreview } from '../repositories/csv.ts';
import { BackupSection } from './BackupSection.tsx';
import { EraseSection } from './EraseSection.tsx';
import { messageOf, styles, type ScreenProps } from './shared.tsx';

const MAX_PROBLEMS_SHOWN = 20;

export function DataScreen({ db }: ScreenProps) {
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
      if (count === 0) return 'There are no transactions to export';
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
      return `Transactions imported: ${newTransactions}`;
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
        }}
      />

      <Text style={styles.heading}>Export to a spreadsheet</Text>
      <Text>
        Saves all transactions as a CSV file. The file is not encrypted: anyone who has it can read it. It leaves out
        opening balances, recurring transactions, savings goals and budgets.
      </Text>
      <Button title="Export CSV" disabled={busy} onPress={() => void exportFile()} />

      <Text style={styles.heading}>Import from a spreadsheet</Text>
      <Text>
        Needs the columns date (YYYY-MM-DD), type, amount, currency and category. Account and note are optional. You
        can check the result before anything is saved.
      </Text>
      <Button title="Choose CSV file" disabled={busy} onPress={() => void chooseFile()} />
      {message ? <Text accessibilityRole="alert">{message}</Text> : null}
      {pending ? (
        <>
          <PreviewSummary preview={pending.preview} />
          {pending.preview.problems.length === 0 && pending.preview.newTransactions > 0 ? (
            <Button title="Import" disabled={busy} onPress={() => void importFile(pending.text)} />
          ) : null}
          <Button title="Cancel" disabled={busy} onPress={() => setPending(null)} />
        </>
      ) : null}

      <EraseSection
        db={db}
        onErasing={() => {
          setPending(null);
          setMessage('');
          setErasures((current) => current + 1);
        }}
      />
    </ScrollView>
  );
}

function PreviewSummary({ preview }: { preview: ImportPreview }) {
  const { newTransactions, duplicates, newCategories, newAccounts, problems } = preview;
  if (problems.length > 0) {
    return (
      <>
        <Text style={styles.problem}>Nothing can be imported until these rows are fixed (row 1 is the header):</Text>
        {problems.slice(0, MAX_PROBLEMS_SHOWN).map(({ row, message }, index) => (
          <Text key={index} style={styles.problem}>
            Row {row}: {message}
          </Text>
        ))}
        {problems.length > MAX_PROBLEMS_SHOWN ? (
          <Text style={styles.problem}>and {problems.length - MAX_PROBLEMS_SHOWN} more</Text>
        ) : null}
      </>
    );
  }
  return (
    <>
      <Text style={styles.strong}>New transactions: {newTransactions}</Text>
      <Text>Already in the app, skipped: {duplicates}</Text>
      {newCategories.length > 0 ? (
        <Text>New categories: {newCategories.map(({ name, type }) => `${name} (${type})`).join(', ')}</Text>
      ) : null}
      {newAccounts.length > 0 ? (
        <Text>
          New accounts, with a zero opening balance:{' '}
          {newAccounts.map(({ name, currencyCode }) => `${name} (${currencyCode})`).join(', ')}
        </Text>
      ) : null}
    </>
  );
}
