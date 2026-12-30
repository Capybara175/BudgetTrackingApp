import { TextInput } from 'react-native';

import { isSupportedCurrency } from '../domain/currency.ts';
import { ValidationError } from '../domain/errors.ts';
import { parseAmount } from '../domain/money.ts';
import type { Account, Category, TransactionType } from '../domain/types.ts';
import { labelOf, Options, styles } from './shared.tsx';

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
  onChange(fields: Partial<FieldValues>): void;
}

export function TransactionFields({ values, datePlaceholder, categories, accounts, editing, onChange }: Props) {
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
          { value: 'expense', label: 'expense' },
          { value: 'income', label: 'income' },
        ]}
        selected={values.type}
        onSelect={(type) => onChange({ type, categoryId: values.type === type ? values.categoryId : '' })}
      />
      <TextInput
        style={styles.input}
        accessibilityLabel="Amount"
        placeholder="Amount, such as 120.50"
        keyboardType="numbers-and-punctuation"
        value={values.amount}
        onChangeText={(amount) => onChange({ amount })}
      />
      <TextInput
        style={styles.input}
        accessibilityLabel="Currency code"
        placeholder="Currency code, such as PHP"
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={3}
        value={values.currencyCode}
        onChangeText={(currencyCode) => onChange({ currencyCode })}
      />
      <TextInput
        style={styles.input}
        accessibilityLabel="Date"
        placeholder={datePlaceholder}
        keyboardType="numbers-and-punctuation"
        value={values.date}
        onChangeText={(date) => onChange({ date })}
      />
      <Options
        options={categoryOptions.map((category) => ({ value: category.id, label: labelOf(category) }))}
        selected={values.categoryId}
        onSelect={(categoryId) => onChange({ categoryId })}
      />
      {accountOptions.length > 0 ? (
        <Options
          options={[
            { value: null, label: 'no account' },
            ...accountOptions.map((account) => ({ value: account.id, label: labelOf(account) })),
          ]}
          selected={values.accountId}
          onSelect={selectAccount}
        />
      ) : null}
      <TextInput
        style={styles.input}
        accessibilityLabel="Note"
        placeholder="Note (optional)"
        value={values.note}
        onChangeText={(note) => onChange({ note })}
      />
    </>
  );
}
