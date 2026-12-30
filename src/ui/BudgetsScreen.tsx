import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, View, type ScrollViewInstance } from 'react-native';

import type { CategoryLimit } from '../domain/budgets.ts';
import { toIsoDate } from '../domain/date.ts';
import { percentOf } from '../domain/money.ts';
import type { Category, Settings, Transaction } from '../domain/types.ts';
import { createBudgetsRepository, type BudgetInput, type BudgetWithProgress } from '../repositories/budgets.ts';
import { createCategoriesRepository } from '../repositories/categories.ts';
import { createSettingsRepository } from '../repositories/settings.ts';
import { createTransactionsRepository } from '../repositories/transactions.ts';
import { BudgetAllocation } from './BudgetAllocation.tsx';
import { BudgetForm } from './BudgetForm.tsx';
import { useDisplay } from './display.tsx';
import { Button, Text } from './elements.tsx';
import { type ScreenProps } from './shared.tsx';

/** `budgetId` is the open budget, or null for a new one or the list. */
interface Place {
  view: 'list' | 'form' | 'details' | 'allocate';
  budgetId: string | null;
}

interface Data {
  budgets: BudgetWithProgress[];
  categories: Category[];
  settings: Settings;
  /** The budget that `transactions` belongs to. */
  budgetId: string | null;
  transactions: Transaction[];
}

const LIST: Place = { view: 'list', budgetId: null };

function timeOf({ startDate, endDate }: BudgetWithProgress) {
  const today = toIsoDate(new Date());
  return today < startDate ? 'upcoming' : today > endDate ? 'past' : 'current';
}

export function BudgetsScreen({ db, revision }: ScreenProps) {
  const { t, money, messageOf, labelOf, periodLabel, alertProblem, confirmDelete, styles } = useDisplay();
  const [repository] = useState(() => createBudgetsRepository(db));
  const [data, setData] = useState<Data | null>(null);
  const [place, setPlace] = useState(LIST);
  const [problem, setProblem] = useState('');
  const scroll = useRef<ScrollViewInstance>(null);

  const read = useCallback(
    async (budgetId: string | null): Promise<Data> => {
      const [budgets, categories, settings] = await Promise.all([
        repository.list(),
        createCategoriesRepository(db).list(),
        createSettingsRepository(db).get(),
      ]);
      const budget = budgets.find(({ id }) => id === budgetId);
      const transactions = budget
        ? await createTransactionsRepository(db).list({
            from: budget.startDate,
            to: budget.endDate,
            currencyCode: budget.currencyCode,
            type: 'expense',
          })
        : [];
      return { budgets, categories, settings, budgetId, transactions };
    },
    [db, repository],
  );

  useEffect(() => {
    let active = true;
    read(place.budgetId).then(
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
  }, [read, place.budgetId, revision, messageOf]);

  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [place]);

  function open(next: Place) {
    // The previous budget's transactions must not appear under the next one while it loads.
    if (next.budgetId !== place.budgetId) {
      setData((current) => current && { ...current, budgetId: next.budgetId, transactions: [] });
    }
    setPlace(next);
  }

  /** Reads before moving on, so that the details never show the old version. */
  async function showSaved(id: string) {
    try {
      setData(await read(id));
    } catch (error) {
      // The change itself was saved, so this is not the form's problem.
      setProblem(t('Saved, but the screen could not be updated: {problem}', { problem: messageOf(error) }));
    }
    open({ view: 'details', budgetId: id });
  }

  const budget = data?.budgets.find(({ id }) => id === place.budgetId) ?? null;

  async function save(input: BudgetInput, categories: CategoryLimit[]) {
    const saved = budget ? await repository.update(budget.id, input) : await repository.create(input, categories);
    await showSaved(saved.id);
  }

  async function remove(id: string) {
    try {
      await repository.delete(id);
      setData((current) => current && { ...current, budgets: current.budgets.filter((item) => item.id !== id) });
      open(LIST);
    } catch (error) {
      alertProblem(error);
    }
  }

  function progress(spentMinor: number, limitMinor: number, remainingMinor: number, currencyCode: string) {
    return (
      <>
        <Text>
          {t('Spent {spent} of {limit} {currency} · {percent}%', {
            spent: money(spentMinor, currencyCode),
            limit: money(limitMinor, currencyCode),
            currency: currencyCode,
            percent: percentOf(spentMinor, limitMinor),
          })}
        </Text>
        <Text style={remainingMinor < 0 ? styles.problem : undefined}>
          {t(remainingMinor < 0 ? 'Over by: {amount}' : 'Remaining: {amount}', {
            amount: money(Math.abs(remainingMinor), currencyCode),
          })}
        </Text>
      </>
    );
  }

  const describe = (item: BudgetWithProgress) => (
    <>
      <Text style={styles.strong}>
        {periodLabel({ from: item.startDate, to: item.endDate })} · {t(timeOf(item))}
      </Text>
      {progress(item.spentMinor, item.limitMinor, item.remainingMinor, item.currencyCode)}
    </>
  );

  function details(item: BudgetWithProgress, loaded: Data) {
    const { id, currencyCode } = item;
    const categoryName = (categoryId: string) => {
      const category = loaded.categories.find((candidate) => candidate.id === categoryId);
      return category && labelOf(category);
    };
    return (
      <>
        <Button title={t('Back to all budgets')} onPress={() => open(LIST)} />
        {describe(item)}
        <View style={styles.row}>
          <Button title={t('Edit')} onPress={() => open({ view: 'form', budgetId: id })} />
          <Button title={t('Allocate categories')} onPress={() => open({ view: 'allocate', budgetId: id })} />
          <Button
            title={t('Delete')}
            isDanger
            onPress={() => confirmDelete('budget', () => void remove(id), 'Its transactions stay.')}
          />
        </View>

        {item.categories.length > 0 ? (
          <>
            <Text style={styles.heading}>{t('Categories')}</Text>
            {item.categories.map((category) => (
              <View key={category.categoryId} style={styles.item}>
                <Text style={styles.strong}>{labelOf(category)}</Text>
                {progress(category.spentMinor, category.limitMinor, category.remainingMinor, currencyCode)}
              </View>
            ))}
            <View style={styles.item}>
              <Text>
                {t('Spent in other categories: {amount} {currency}', {
                  amount: money(item.otherSpentMinor, currencyCode),
                  currency: currencyCode,
                })}
              </Text>
              <Text>
                {t('Not allocated: {amount}', { amount: money(item.limitMinor - item.allocatedMinor, currencyCode) })}
              </Text>
            </View>
          </>
        ) : null}

        <Text style={styles.heading}>{t('Expenses ({count})', { count: loaded.transactions.length })}</Text>
        {loaded.transactions.map((transaction) => (
          <View key={transaction.id} style={styles.item}>
            <Text>
              {transaction.transactionDate} · {categoryName(transaction.categoryId)}
            </Text>
            <Text>
              {money(transaction.amountMinor, currencyCode)} {currencyCode}
            </Text>
            {transaction.note ? <Text>{transaction.note}</Text> : null}
          </View>
        ))}
      </>
    );
  }

  function content(loaded: Data) {
    if (place.view === 'form') {
      return (
        <BudgetForm
          key={place.budgetId ?? 'new'}
          budgets={loaded.budgets}
          preferredCurrency={loaded.settings.preferredCurrencyCode ?? ''}
          periodRules={loaded.settings}
          editing={budget}
          onSave={save}
          onCancel={() => open(budget ? { view: 'details', budgetId: budget.id } : LIST)}
        />
      );
    }
    if (place.view === 'allocate' && budget) {
      return (
        <BudgetAllocation
          key={budget.id}
          budget={budget}
          categories={loaded.categories}
          onSave={async (limits) => {
            await repository.allocate(budget.id, limits);
            await showSaved(budget.id);
          }}
          onCancel={() => open({ view: 'details', budgetId: budget.id })}
        />
      );
    }
    if (place.view === 'details' && budget) return details(budget, loaded);
    return (
      <>
        <Text style={styles.heading}>{t('Budgets')}</Text>
        <Text>{t('A budget counts every expense in its period and currency, from all accounts.')}</Text>
        <Button title={t('New budget')} onPress={() => open({ view: 'form', budgetId: null })} />
        {loaded.budgets.length === 0 ? <Text>{t('No budgets yet')}</Text> : null}
        {loaded.budgets.map((item) => (
          <View key={item.id} style={styles.item}>
            {describe(item)}
            <View style={styles.row}>
              <Button
                title={t('Open')}
                accessibilityLabel={t('Open budget {from} to {to}', { from: item.startDate, to: item.endDate })}
                onPress={() => open({ view: 'details', budgetId: item.id })}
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
