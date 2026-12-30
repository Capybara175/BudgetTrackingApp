import { useRef, useState } from 'react';
import { Alert, Button, Text, TextInput, View } from 'react-native';

import { toIsoDate } from '../domain/date.ts';
import { formatAmount, parseAmount } from '../domain/money.ts';
import { boxAmount } from '../domain/savings.ts';
import type { GoalStatus, SavingsEntry } from '../domain/types.ts';
import type { GoalWithProgress, SavingsRepository } from '../repositories/savings.ts';
import { alertProblem, confirmDelete, messageOf, styles } from './shared.tsx';

interface Props {
  goal: GoalWithProgress;
  entries: SavingsEntry[];
  repository: SavingsRepository;
  /** Reads the goal and its entries again. */
  onChanged(): Promise<void>;
  onEdit(): void;
}

export function GoalDetails({ goal, entries, repository, onChanged, onEdit }: Props) {
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const busy = useRef(false);

  const money = (minor: number) => formatAmount(minor, goal.currencyCode);
  const { id, boxStepMinor, boxCount, status } = goal;

  /** One at a time, so that a double tap cannot record something twice. */
  async function run(action: () => Promise<void>, report: (error: unknown) => void) {
    if (busy.current) return;
    busy.current = true;
    try {
      await action();
      await onChanged();
    } catch (error) {
      report(error);
    } finally {
      busy.current = false;
    }
  }

  const record = (save: (entryDate: string) => Promise<void>, report: (error: unknown) => void) =>
    run(
      async () => {
        setProblem('');
        // Blank means today, worked out now: the app can stay open past midnight.
        await save(date.trim() || toIsoDate(new Date()));
        setAmount('');
        setDate('');
        setNote('');
      },
      report,
    );

  const add = (type: SavingsEntry['type']) =>
    record(
      (entryDate) =>
        repository.addEntry(id, { type, amountMinor: parseAmount(amount, goal.currencyCode), entryDate, note }),
      (error) => setProblem(messageOf(error)),
    );

  const setStatus = (next: GoalStatus) => run(() => repository.setStatus(id, next), alertProblem);

  const confirmComplete = () =>
    Alert.alert(
      'Complete this goal?',
      'Its history stays, but its money is no longer set aside. If you spend it, add the purchase as a normal expense.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Complete', onPress: () => void setStatus('completed') },
      ],
    );

  return (
    <>
      <View style={styles.row}>
        <Button title="Edit" onPress={onEdit} />
        {status === 'active' ? <Button title="Pause" onPress={() => void setStatus('paused')} /> : null}
        {status === 'paused' ? <Button title="Resume" onPress={() => void setStatus('active')} /> : null}
        {status === 'completed' ? (
          <Button title="Reopen" onPress={() => void setStatus('active')} />
        ) : (
          <Button title="Complete" onPress={confirmComplete} />
        )}
        <Button
          title="Delete"
          color="#b00020"
          onPress={() =>
            confirmDelete(
              'savings goal',
              () => void run(() => repository.delete(id), alertProblem),
              'Its savings history is deleted too. Transactions and account balances do not change.',
            )
          }
        />
      </View>

      {status === 'completed' ? null : (
        <>
          <Text style={styles.heading}>{status === 'paused' ? 'Withdraw' : 'Contribute or withdraw'}</Text>
          <TextInput
            style={styles.input}
            accessibilityLabel="Amount"
            placeholder="Amount, such as 120.50"
            keyboardType="numbers-and-punctuation"
            value={amount}
            onChangeText={setAmount}
          />
          <TextInput
            style={styles.input}
            accessibilityLabel="Date"
            placeholder="Date (YYYY-MM-DD), blank for today"
            keyboardType="numbers-and-punctuation"
            value={date}
            onChangeText={setDate}
          />
          <TextInput
            style={styles.input}
            accessibilityLabel="Note"
            placeholder="Note (optional)"
            value={note}
            onChangeText={setNote}
          />
          {problem ? (
            <Text style={styles.problem} accessibilityRole="alert">
              {problem}
            </Text>
          ) : null}
          <View style={styles.row}>
            {status === 'active' ? <Button title="Contribute" onPress={() => void add('contribution')} /> : null}
            <Button title="Withdraw" onPress={() => void add('withdrawal')} />
          </View>
        </>
      )}

      {boxStepMinor !== null && boxCount !== null ? (
        <>
          <Text style={styles.heading}>Boxes</Text>
          {status === 'active' ? (
            <Text>Tap a box to save its amount, with the date and note above. To undo it, delete it from the history.</Text>
          ) : null}
          <View style={styles.row}>
            {Array.from({ length: boxCount }, (_, index) => index + 1).map((box) => {
              const isFilled = goal.filledBoxes.includes(box);
              const label = money(boxAmount(boxStepMinor, box)).replace(/\.0+$/, '');
              return (
                <Button
                  key={box}
                  title={isFilled ? `✓ ${label}` : label}
                  accessibilityLabel={`Box ${box}, ${label}${isFilled ? ', filled' : ''}`}
                  disabled={isFilled || status !== 'active'}
                  onPress={() =>
                    // An alert, because the form above can be scrolled out of sight.
                    void record((entryDate) => repository.fillBox(id, box, entryDate, note), alertProblem)
                  }
                />
              );
            })}
          </View>
        </>
      ) : null}

      <Text style={styles.heading}>History</Text>
      {entries.length === 0 ? <Text>Nothing saved yet</Text> : null}
      {entries.map((entry) => (
        <View key={entry.id} style={styles.item}>
          <Text>
            {entry.entryDate} · {entry.type === 'contribution' ? '+' : '-'}
            {money(entry.amountMinor)} {goal.currencyCode}
            {entry.boxNumber === null ? '' : ` · box ${entry.boxNumber}`}
          </Text>
          {entry.note ? <Text>{entry.note}</Text> : null}
          {status === 'completed' ? null : (
            <View style={styles.row}>
              <Button
                title="Delete"
                color="#b00020"
                onPress={() =>
                  confirmDelete(entry.type, () => void run(() => repository.deleteEntry(entry.id), alertProblem))
                }
              />
            </View>
          )}
        </View>
      ))}
    </>
  );
}
