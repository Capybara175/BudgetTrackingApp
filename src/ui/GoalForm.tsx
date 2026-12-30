import { useRef, useState } from 'react';

import { isSupportedCurrency } from '../domain/currency.ts';
import { ValidationError } from '../domain/errors.ts';
import { formatAmount, parseAmount } from '../domain/money.ts';
import { boxTarget, MAX_BOXES } from '../domain/savings.ts';
import type { Account } from '../domain/types.ts';
import type { GoalInput, GoalPlan, GoalWithProgress } from '../repositories/savings.ts';
import { useDisplay } from './display.tsx';
import { Button, Text, TextInput } from './elements.tsx';
import { Options } from './shared.tsx';

type Kind = 'simple' | 'boxes';

interface Props {
  accounts: Account[];
  preferredCurrency: string;
  /** The goal being edited, or null for a new one. */
  editing: GoalWithProgress | null;
  onSave(input: GoalInput): Promise<void>;
  onCancel(): void;
}

function initialValues(goal: GoalWithProgress | null, preferredCurrency: string) {
  const amount = (minor: number | null) => (goal && minor !== null ? formatAmount(minor, goal.currencyCode) : '');
  return {
    name: goal?.name ?? '',
    kind: (goal && goal.boxCount !== null ? 'boxes' : 'simple') as Kind,
    target: amount(goal?.targetMinor ?? null),
    boxStep: amount(goal?.boxStepMinor ?? null),
    boxCount: goal?.boxCount ? String(goal.boxCount) : '24',
    currencyCode: goal?.currencyCode ?? preferredCurrency,
    accountId: goal?.accountId ?? null,
    targetDate: goal?.targetDate ?? '',
  };
}

type Values = ReturnType<typeof initialValues>;

function readPlan(values: Values, currencyCode: string): GoalPlan {
  if (values.kind === 'simple') return { targetMinor: parseAmount(values.target, currencyCode) };
  const boxCount = values.boxCount.trim();
  // Anything but digits becomes 0, which the repository refuses with an explanation.
  return {
    boxStepMinor: parseAmount(values.boxStep, currencyCode),
    boxCount: /^\d+$/.test(boxCount) ? Number(boxCount) : 0,
  };
}

/** What all boxes add up to, shown while typing; null until the boxes make sense. */
function readBoxTarget(values: Values): number | null {
  const currencyCode = values.currencyCode.trim().toUpperCase();
  if (values.kind !== 'boxes' || !isSupportedCurrency(currencyCode)) return null;
  try {
    const plan = readPlan(values, currencyCode);
    if (!('boxCount' in plan) || plan.boxCount < 1 || plan.boxCount > MAX_BOXES) return null;
    const target = boxTarget(plan.boxStepMinor, plan.boxCount);
    return Number.isSafeInteger(target) ? target : null;
  } catch {
    return null; // Not finished typing. Saving reports what is wrong.
  }
}

export function GoalForm({ accounts, preferredCurrency, editing, onSave, onCancel }: Props) {
  const { t, money, messageOf, labelOf, styles } = useDisplay();
  const [values, setValues] = useState(() => initialValues(editing, preferredCurrency));
  const [problem, setProblem] = useState('');
  const saving = useRef(false);

  const change = (fields: Partial<Values>) => setValues((current) => ({ ...current, ...fields }));
  const accountOptions = accounts.filter(({ id, isArchived }) => !isArchived || id === editing?.accountId);
  const currency = values.currencyCode.trim().toUpperCase();
  const boxTotal = readBoxTarget(values);

  async function save() {
    if (saving.current) return; // A double tap must not save twice.
    saving.current = true;
    setProblem('');
    try {
      const currencyCode = values.currencyCode.trim().toUpperCase();
      if (!isSupportedCurrency(currencyCode)) {
        throw new ValidationError([{ field: 'currencyCode', message: 'Enter a supported currency code, such as PHP' }]);
      }
      await onSave({
        name: values.name,
        currencyCode,
        accountId: values.accountId,
        targetDate: values.targetDate.trim() || null,
        plan: readPlan(values, currencyCode),
      });
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      saving.current = false;
    }
  }

  return (
    <>
      <Text style={styles.heading}>{t(editing ? 'Edit savings goal' : 'New savings goal')}</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel={t('Goal name')}
        placeholder={t('Name')}
        value={values.name}
        onChangeText={(name) => change({ name })}
      />
      <Options
        options={[
          { value: 'simple', label: t('target amount') },
          { value: 'boxes', label: t('box challenge') },
        ]}
        selected={values.kind}
        onSelect={(kind) => change({ kind })}
      />
      {values.kind === 'simple' ? (
        <TextInput
          style={styles.input}
          accessibilityLabel={t('Target amount')}
          placeholder={t('Target amount, such as 30000')}
          keyboardType="numbers-and-punctuation"
          value={values.target}
          onChangeText={(target) => change({ target })}
        />
      ) : (
        <>
          <Text>{t('Box 1 is the first amount, box 2 is twice that, box 3 three times, and so on.')}</Text>
          <TextInput
            style={styles.input}
            accessibilityLabel={t('Amount of the first box')}
            placeholder={t('Amount of the first box, such as 100')}
            keyboardType="numbers-and-punctuation"
            value={values.boxStep}
            onChangeText={(boxStep) => change({ boxStep })}
          />
          <TextInput
            style={styles.input}
            accessibilityLabel={t('Number of boxes')}
            placeholder={t('Number of boxes, such as 24')}
            keyboardType="number-pad"
            value={values.boxCount}
            onChangeText={(boxCount) => change({ boxCount })}
          />
          {boxTotal === null ? null : (
            <Text>{t('Target: {amount} {currency}', { amount: money(boxTotal, currency), currency })}</Text>
          )}
        </>
      )}
      <TextInput
        style={styles.input}
        accessibilityLabel={t('Currency code')}
        placeholder={t('Currency code, such as PHP')}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={3}
        value={values.currencyCode}
        onChangeText={(currencyCode) => change({ currencyCode })}
      />
      {accountOptions.length > 0 ? (
        <>
          <Text>{t('Set the money aside in:')}</Text>
          <Options
            options={[
              { value: null, label: t('no account') },
              ...accountOptions.map((account) => ({ value: account.id, label: labelOf(account) })),
            ]}
            selected={values.accountId}
            onSelect={(accountId) => {
              const account = accounts.find(({ id }) => id === accountId);
              // A goal must use its account's currency.
              change({ accountId, ...(account && { currencyCode: account.currencyCode }) });
            }}
          />
        </>
      ) : null}
      <TextInput
        style={styles.input}
        accessibilityLabel={t('Target date')}
        placeholder={t('Target date (YYYY-MM-DD), optional')}
        keyboardType="numbers-and-punctuation"
        value={values.targetDate}
        onChangeText={(targetDate) => change({ targetDate })}
      />
      {problem ? (
        <Text style={styles.problem} accessibilityRole="alert">
          {problem}
        </Text>
      ) : null}
      <Button title={t(editing ? 'Save goal' : 'Add goal')} onPress={() => void save()} />
      <Button title={t('Cancel')} onPress={onCancel} />
    </>
  );
}
