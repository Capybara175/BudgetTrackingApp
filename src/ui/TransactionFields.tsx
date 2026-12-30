
import { isSupportedCurrency } from '../domain/currency.ts';
import { ValidationError } from '../domain/errors.ts';
import { parseAmount } from '../domain/money.ts';
import type { Account, Category, TransactionType } from '../domain/types.ts';
import { AmountField } from './AmountField.tsx';
import { DateField } from './DateField.tsx';
import { useDisplay } from './display.tsx';
import { TextInput } from './elements.tsx';
import { Options } from './shared.tsx';

/** What has been typed or chosen, before it is checked. */
export interface FieldValues {
  amount: string;
  type: TransactionType;
  currencyCode: string;
  date: string;
  categoryId: string;
  accountId: string | null;
  note: string;
}

/** New values, or how to work them out from the current ones. */
export type FieldChange = Partial<FieldValues> | ((current: FieldValues) => Partial<FieldValues>);

export const applyChange = (current: FieldValues, change: FieldChange): FieldValues => ({
  ...current,
  ...(typeof change === 'function' ? change(current) : change),
});

export const emptyFields = (currencyCode: string): FieldValues => ({
  amount: '',
  type: 'expense',
  currencyCode,
  /** Blank means today, worked out on saving: the app can stay open past midnight. */
  date: '',
  categoryId: '',
  accountId: null,
  note: '',
});

/** Everything except the date. Throws `ValidationError` if the currency or amount cannot be read. */
export function readFields(values: FieldValues) {
  const currencyCode = values.currencyCode.trim().toUpperCase();
  if (!isSupportedCurrency(currencyCode)) {
    throw new ValidationError([{ field: 'currencyCode', message: 'Enter a supported currency code, such as PHP' }]);
  }
  return {
    amountMinor: parseAmount(values.amount, currencyCode),
    type: values.type,
    currencyCode,
    categoryId: values.categoryId,
    accountId: values.accountId,
    note: values.note,
  };
}

interface Props {
  values: FieldValues;
  datePlaceholder: string;
  categories: Category[];
  accounts: Account[];
  /** The stored version when editing: only it may keep an archived category or account. */
  editing?: { categoryId: string; accountId: string | null } | null;
  firstDayOfWeek: number;
  startWithKeypad?: boolean;
  onChange(change: FieldChange): void;
}

export function TransactionFields({
  values,
  datePlaceholder,
  categories,
  accounts,
  editing,
  firstDayOfWeek,
  startWithKeypad = false,
  onChange,
}: Props) {
  const { t, labelOf, styles } = useDisplay();
  const categoryOptions = categories.filter(
    ({ id, type, isArchived }) => type === values.type && (!isArchived || id === editing?.categoryId),
  );
  const accountOptions = accounts.filter(({ id, isArchived }) => !isArchived || id === editing?.accountId);

  function selectAccount(accountId: string | null) {
    const account = accounts.find(({ id }) => id === accountId);
    // A transaction must use its account's currency.
    onChange({ accountId, ...(account && { currencyCode: account.currencyCode }) });
  }

  return (
    <>
      <Options
        options={[
          { value: 'expense', label: t('expense') },
          { value: 'income', label: t('income') },
        ]}
        selected={values.type}
        onSelect={(type) => onChange({ type, categoryId: values.type === type ? values.categoryId : '' })}
      />
      <AmountField
        value={values.amount}
        currencyCode={values.currencyCode}
        startOpen={startWithKeypad}
        onChange={(change) => onChange((current) => ({ amount: change(current.amount) }))}
      />
      <TextInput
        style={styles.input}
        accessibilityLabel={t('Currency code')}
        placeholder={t('Currency code, such as PHP')}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={3}
        value={values.currencyCode}
        onChangeText={(currencyCode) => onChange({ currencyCode })}
      />
      <DateField
        value={values.date}
        placeholder={datePlaceholder}
        firstDayOfWeek={firstDayOfWeek}
        onChange={(date) => onChange({ date })}
      />
      <Options
        options={categoryOptions.map((category) => ({ value: category.id, label: labelOf(category) }))}
        selected={values.categoryId}
        onSelect={(categoryId) => onChange({ categoryId })}
      />
      {accountOptions.length > 0 ? (
        <Options
          options={[
            { value: null, label: t('no account') },
            ...accountOptions.map((account) => ({ value: account.id, label: labelOf(account) })),
          ]}
          selected={values.accountId}
          onSelect={selectAccount}
        />
      ) : null}
      <TextInput
        style={styles.input}
        accessibilityLabel={t('Name or note')}
        placeholder={t('Name or note (optional)')}
        value={values.note}
        onChangeText={(note) => onChange({ note })}
      />
    </>
  );
}
