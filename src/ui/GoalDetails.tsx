import { useRef, useState } from 'react';
import { Alert, View } from 'react-native';

import { toIsoDate } from '../domain/date.ts';
import { displayAmount } from '../domain/display.ts';
import { parseAmount } from '../domain/money.ts';
import { boxAmount } from '../domain/savings.ts';
import type { GoalStatus, SavingsEntry } from '../domain/types.ts';
import type { GoalWithProgress, SavingsRepository } from '../repositories/savings.ts';
import { useDisplay } from './display.tsx';
import { Button, Text, TextInput } from './elements.tsx';

interface Props {
  goal: GoalWithProgress;
  entries: SavingsEntry[];
  repository: SavingsRepository;
  /** Reads the goal and its entries again. */
  onChanged(): Promise<void>;
  onEdit(): void;
}

export function GoalDetails({ goal, entries, repository, onChanged, onEdit }: Props) {
  const { t, money, settings, messageOf, alertProblem, confirmDelete, styles } = useDisplay();
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const busy = useRef(false);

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
      t('Complete this goal?'),
      t('Its history stays, but its money is no longer set aside. If you spend it, add the purchase as a normal expense.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Complete'), onPress: () => void setStatus('completed') },
      ],
    );

  return (
    <>
      <View style={styles.row}>
        <Button title={t('Edit')} onPress={onEdit} />
        {status === 'active' ? <Button title={t('Pause')} onPress={() => void setStatus('paused')} /> : null}
        {status === 'paused' ? <Button title={t('Resume')} onPress={() => void setStatus('active')} /> : null}
        {status === 'completed' ? (
          <Button title={t('Reopen')} onPress={() => void setStatus('active')} />
        ) : (
          <Button title={t('Complete')} onPress={confirmComplete} />
        )}
        <Button
          title={t('Delete')}
          isDanger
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
          <Text style={styles.heading}>{t(status === 'paused' ? 'Withdraw' : 'Contribute or withdraw')}</Text>
          <TextInput
            style={styles.input}
            accessibilityLabel={t('Amount')}
            placeholder={t('Amount, such as 120.50')}
            keyboardType="numbers-and-punctuation"
            value={amount}
            onChangeText={setAmount}
          />
          <TextInput
            style={styles.input}
            accessibilityLabel={t('Date')}
            placeholder={t('Date (YYYY-MM-DD), blank for today')}
            keyboardType="numbers-and-punctuation"
            value={date}
            onChangeText={setDate}
          />
          <TextInput
            style={styles.input}
            accessibilityLabel={t('Note')}
            placeholder={t('Note (optional)')}
            value={note}
            onChangeText={setNote}
          />
          {problem ? (
            <Text style={styles.problem} accessibilityRole="alert">
              {problem}
            </Text>
          ) : null}
          <View style={styles.row}>
            {status === 'active' ? <Button title={t('Contribute')} onPress={() => void add('contribution')} /> : null}
            <Button title={t('Withdraw')} onPress={() => void add('withdrawal')} />
          </View>
        </>
      )}

      {boxStepMinor !== null && boxCount !== null ? (
        <>
          <Text style={styles.heading}>{t('Boxes')}</Text>
          {status === 'active' ? (
            <Text>
              {t('Tap a box to save its amount, with the date and note above. To undo it, delete it from the history.')}
            </Text>
          ) : null}
          <View style={styles.row}>
            {Array.from({ length: boxCount }, (_, index) => index + 1).map((box) => {
              const isFilled = goal.filledBoxes.includes(box);
              // Zero decimals would only make the many buttons wider.
              const amount = displayAmount(boxAmount(boxStepMinor, box), goal.currencyCode, {
                ...settings,
                hidesZeroDecimals: true,
              });
              // Without amounts the number still tells the boxes apart.
              const label = settings.hidesAmounts ? t('box {box}', { box }) : amount;
              return (
                <Button
                  key={box}
                  title={isFilled ? `✓ ${label}` : label}
                  accessibilityLabel={t(isFilled ? 'Box {box}, {amount}, filled' : 'Box {box}, {amount}', { box, amount })}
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

      <Text style={styles.heading}>{t('History')}</Text>
      {entries.length === 0 ? <Text>{t('Nothing saved yet')}</Text> : null}
      {entries.map((entry) => (
        <View key={entry.id} style={styles.item}>
          <Text>
            {entry.entryDate} · {entry.type === 'contribution' ? '+' : '-'}
            {money(entry.amountMinor, goal.currencyCode)} {goal.currencyCode}
            {entry.boxNumber === null ? '' : ` · ${t('box {box}', { box: entry.boxNumber })}`}
          </Text>
          {entry.note ? <Text>{entry.note}</Text> : null}
          {status === 'completed' ? null : (
            <View style={styles.row}>
              <Button
                title={t('Delete')}
                isDanger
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
