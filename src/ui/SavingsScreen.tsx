import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, View, type ScrollViewInstance } from 'react-native';

import { percentOf } from '../domain/money.ts';
import { goalStatusLabel } from '../domain/savings.ts';
import type { SavingsEntry } from '../domain/types.ts';
import { createAccountsRepository, type AccountWithBalance } from '../repositories/accounts.ts';
import { createSavingsRepository, type GoalInput, type GoalWithProgress } from '../repositories/savings.ts';
import { createSettingsRepository } from '../repositories/settings.ts';
import { useDisplay } from './display.tsx';
import { Button, Text } from './elements.tsx';
import { GoalDetails } from './GoalDetails.tsx';
import { GoalForm } from './GoalForm.tsx';
import { type ScreenProps } from './shared.tsx';

/** `goalId` is the open goal, or null for a new one or the list. */
interface Place {
  view: 'list' | 'form' | 'details';
  goalId: string | null;
}

interface Data {
  /** The goal that `entries` belongs to. */
  goalId: string | null;
  goals: GoalWithProgress[];
  accounts: AccountWithBalance[];
  preferredCurrency: string;
  entries: SavingsEntry[];
}

const LIST: Place = { view: 'list', goalId: null };

export function SavingsScreen({ db, revision }: ScreenProps) {
  const { t, money, messageOf, labelOf, styles } = useDisplay();
  const [repository] = useState(() => createSavingsRepository(db));
  const [data, setData] = useState<Data | null>(null);
  const [place, setPlace] = useState(LIST);
  const [problem, setProblem] = useState('');
  const scroll = useRef<ScrollViewInstance>(null);

  const read = useCallback(
    async (goalId: string | null): Promise<Data> => {
      const [goals, accounts, settings, entries] = await Promise.all([
        repository.list(),
        createAccountsRepository(db).list(),
        createSettingsRepository(db).get(),
        goalId === null ? [] : repository.entries(goalId),
      ]);
      return { goalId, goals, accounts, preferredCurrency: settings.preferredCurrencyCode ?? '', entries };
    },
    [db, repository],
  );

  useEffect(() => {
    let active = true;
    read(place.goalId).then(
      (result) => {
        if (!active) return;
        setData(result);
        setProblem('');
      },
      (error: unknown) => {
        if (active) setProblem(messageOf(error));
      },
    );
    return () => {
      active = false;
    };
  }, [read, place.goalId, revision, messageOf]);

  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [place]);

  function open(next: Place) {
    // The previous goal's history must not appear under the next one while it loads.
    if (next.goalId !== place.goalId) setData((current) => current && { ...current, goalId: next.goalId, entries: [] });
    setPlace(next);
  }

  /** Never throws: the change itself was saved, so it must not look as if it failed. */
  async function reload() {
    try {
      const result = await read(place.goalId);
      // Another goal may have been opened meanwhile. Its history is the one to keep.
      setData((current) =>
        current && current.goalId !== result.goalId
          ? { ...result, goalId: current.goalId, entries: current.entries }
          : result,
      );
      setProblem('');
    } catch (error) {
      setProblem(t('Saved, but the screen could not be updated: {problem}', { problem: messageOf(error) }));
    }
  }

  const goal = data?.goals.find(({ id }) => id === place.goalId) ?? null;

  async function save(input: GoalInput) {
    const saved = goal ? await repository.update(goal.id, input) : await repository.create(input);
    try {
      // Read before moving on, so that the details never show the old version.
      setData(await read(saved.id));
    } catch {
      // The goal was saved, so this is not the form's problem. Opening the goal reads it again.
    }
    open({ view: 'details', goalId: saved.id });
  }

  function describe(item: GoalWithProgress) {
    const account = data?.accounts.find(({ id }) => id === item.accountId);
    const { savedMinor, targetMinor, currencyCode, boxCount } = item;
    return (
      <>
        <Text style={styles.strong}>
          {item.name} · {t(goalStatusLabel(item))}
        </Text>
        <Text>
          {t('{saved} of {target} {currency} · {percent}%', {
            saved: money(savedMinor, currencyCode),
            target: money(targetMinor, currencyCode),
            currency: currencyCode,
            percent: percentOf(savedMinor, targetMinor),
          })}
          {boxCount === null
            ? ''
            : ` · ${t('{filled} of {count} boxes', { filled: item.filledBoxes.length, count: boxCount })}`}
        </Text>
        {item.targetDate ? <Text>{t('Target date: {date}', { date: item.targetDate })}</Text> : null}
        {account ? (
          <Text>
            {t(item.status === 'completed' ? 'Was set aside in {account}' : 'Set aside in {account}', {
              account: labelOf(account),
            })}
          </Text>
        ) : null}
      </>
    );
  }

  function content(loaded: Data) {
    if (place.view === 'form') {
      return (
        <GoalForm
          key={place.goalId ?? 'new'}
          accounts={loaded.accounts}
          preferredCurrency={loaded.preferredCurrency}
          editing={goal}
          onSave={save}
          onCancel={() => open(goal ? { view: 'details', goalId: goal.id } : LIST)}
        />
      );
    }
    if (place.view === 'details' && goal) {
      return (
        <>
          <Button title={t('Back to all goals')} onPress={() => open(LIST)} />
          {describe(goal)}
          <GoalDetails
            key={goal.id}
            goal={goal}
            entries={loaded.entries}
            repository={repository}
            onChanged={reload}
            onEdit={() => open({ view: 'form', goalId: goal.id })}
          />
        </>
      );
    }
    // Also where a goal that was just deleted leads.
    return (
      <>
        <Text style={styles.heading}>{t('Savings goals')}</Text>
        <Text>{t('Saving sets money aside. It stays in your account and is not counted as an expense.')}</Text>
        <Button title={t('New goal')} onPress={() => open({ view: 'form', goalId: null })} />
        {loaded.goals.length === 0 ? <Text>{t('No savings goals yet')}</Text> : null}
        {loaded.goals.map((item) => (
          <View key={item.id} style={styles.item}>
            {describe(item)}
            <View style={styles.row}>
              <Button
                title={t('Open')}
                accessibilityLabel={t('Open {name}', { name: item.name })}
                onPress={() => open({ view: 'details', goalId: item.id })}
              />
            </View>
          </View>
        ))}
      </>
    );
  }

  return (
    <ScrollView
      ref={scroll}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      {problem ? (
        <Text style={styles.problem} accessibilityRole="alert">
          {problem}
        </Text>
      ) : null}
      {data ? content(data) : null}
    </ScrollView>
  );
}
