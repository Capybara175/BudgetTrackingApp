import { useEffect, useRef, useState } from 'react';
import { ScrollView, View, type ScrollViewInstance } from 'react-native';

import { combineBalances } from '../domain/balances.ts';
import { isSupportedCurrency } from '../domain/currency.ts';
import { formatAmount, parseBalance } from '../domain/money.ts';
import { ACCOUNT_TYPES, type AccountType } from '../domain/types.ts';
import { createAccountsRepository, type AccountWithBalance } from '../repositories/accounts.ts';
import { createSettingsRepository } from '../repositories/settings.ts';
import { useDisplay } from './display.tsx';
import { Button, Text, TextInput } from './elements.tsx';
import { Options, type ScreenProps } from './shared.tsx';

const TYPE_LABELS = {
  cash: 'cash',
  bank: 'bank',
  credit_card: 'credit card',
  e_wallet: 'e-wallet',
  other: 'other',
} as const satisfies Record<AccountType, string>;

const emptyForm = (currencyCode: string) => ({
  name: '',
  accountType: 'cash' as AccountType,
  currencyCode,
  openingBalance: '',
});

export function AccountsScreen({ db, revision }: ScreenProps) {
  const { t, money, messageOf, labelOf, alertProblem, confirmDelete, styles } = useDisplay();
  const [repository] = useState(() => createAccountsRepository(db));
  const [accounts, setAccounts] = useState<AccountWithBalance[]>([]);
  const [preferredCurrency, setPreferredCurrency] = useState('');
  const [form, setForm] = useState(() => emptyForm(''));
  const [editing, setEditing] = useState<AccountWithBalance | null>(null);
  const [problem, setProblem] = useState('');
  const scroll = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    let active = true;
    Promise.all([repository.list(), createSettingsRepository(db).get()]).then(
      ([list, settings]) => {
        if (!active) return;
        const preferred = settings.preferredCurrencyCode ?? '';
        setAccounts(list);
        setPreferredCurrency(preferred);
        setForm((current) => ({ ...current, currencyCode: current.currencyCode || preferred }));
      },
      (error: unknown) => {
        if (active) setProblem(messageOf(error));
      },
    );
    return () => {
      active = false;
    };
  }, [db, repository, revision, messageOf]);

  const change = (fields: Partial<typeof form>) => setForm((current) => ({ ...current, ...fields }));

  function reset() {
    setProblem('');
    setEditing(null);
    setForm(emptyForm(preferredCurrency));
  }

  // A double tap cannot add twice, because the second one is refused as a duplicate name.
  async function save() {
    try {
      const currencyCode = form.currencyCode.trim().toUpperCase();
      const input = {
        name: form.name,
        accountType: form.accountType,
        currencyCode,
        // The number of decimals depends on the currency; the repository reports an unsupported one.
        openingBalanceMinor: isSupportedCurrency(currencyCode) ? parseBalance(form.openingBalance, currencyCode) : 0,
      };
      if (editing) await repository.update(editing.id, input);
      else await repository.create(input);
      reset();
      setAccounts(await repository.list());
    } catch (error) {
      setProblem(messageOf(error));
    }
  }

  /** Leaves the form alone, so that acting on one item does not discard what is being typed. */
  async function runOnItem(action: () => Promise<void>) {
    try {
      await action();
      setAccounts(await repository.list());
    } catch (error) {
      alertProblem(error);
    }
  }

  const remove = (id: string) =>
    runOnItem(async () => {
      await repository.delete(id);
      if (editing?.id === id) reset();
    });

  return (
    <ScrollView
      ref={scroll}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <Text style={styles.heading}>{t(editing ? 'Edit account' : 'New account')}</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel={t('Account name')}
        placeholder={t('Name')}
        value={form.name}
        onChangeText={(name) => change({ name })}
      />
      <Options
        options={ACCOUNT_TYPES.map((value) => ({ value, label: t(TYPE_LABELS[value]) }))}
        selected={form.accountType}
        onSelect={(accountType) => change({ accountType })}
      />
      <TextInput
        style={styles.input}
        accessibilityLabel={t('Currency code')}
        placeholder={t('Currency code, such as PHP')}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={3}
        value={form.currencyCode}
        onChangeText={(currencyCode) => change({ currencyCode })}
      />
      <TextInput
        style={styles.input}
        accessibilityLabel={t('Opening balance')}
        placeholder={t('Opening balance, negative if you owe it')}
        keyboardType="numbers-and-punctuation"
        value={form.openingBalance}
        onChangeText={(openingBalance) => change({ openingBalance })}
      />
      {problem ? (
        <Text style={styles.problem} accessibilityRole="alert">
          {problem}
        </Text>
      ) : null}
      <Button title={t(editing ? 'Save account' : 'Add account')} onPress={() => void save()} />
      {editing ? <Button title={t('Cancel')} onPress={reset} /> : null}

      {accounts.length > 0 ? <Text style={styles.heading}>{t('Combined balance')}</Text> : null}
      {combineBalances(accounts).map(({ currencyCode, totals }) => (
        <View key={currencyCode}>
          <Text style={styles.strong}>
            {totals
              ? `${money(totals.balanceMinor, currencyCode)} ${currencyCode}`
              : t('{currency}: too large to show', { currency: currencyCode })}
          </Text>
          {totals && totals.setAsideMinor !== 0 ? (
            <Text>
              {t('Set aside: {setAside} · Available: {available}', {
                setAside: money(totals.setAsideMinor, currencyCode),
                available: money(totals.availableMinor, currencyCode),
              })}
            </Text>
          ) : null}
        </View>
      ))}
      {accounts.some((account) => account.isArchived) ? <Text>{t('Archived accounts are not included.')}</Text> : null}

      {accounts.map((account) => (
        <View key={account.id} style={styles.item}>
          <Text>
            {labelOf(account)} · {t(TYPE_LABELS[account.accountType])}
          </Text>
          <Text>
            {t('Balance: {amount} {currency}', {
              amount: money(account.balanceMinor, account.currencyCode),
              currency: account.currencyCode,
            })}
          </Text>
          {account.setAsideMinor === 0 ? null : (
            <Text>
              {t('Set aside: {setAside} · Available: {available}', {
                setAside: money(account.setAsideMinor, account.currencyCode),
                available: money(account.availableMinor, account.currencyCode),
              })}
            </Text>
          )}
          <View style={styles.row}>
            <Button
              title={t('Edit')}
              onPress={() => {
                setProblem('');
                setEditing(account);
                setForm({
                  name: account.name,
                  accountType: account.accountType,
                  currencyCode: account.currencyCode,
                  openingBalance: formatAmount(account.openingBalanceMinor, account.currencyCode),
                });
                scroll.current?.scrollTo({ y: 0 });
              }}
            />
            <Button
              title={t(account.isArchived ? 'Restore' : 'Archive')}
              onPress={() => void runOnItem(() => repository.setArchived(account.id, !account.isArchived))}
            />
            <Button
              title={t('Delete')}
              isDanger
              onPress={() => confirmDelete('account', () => void remove(account.id))}
            />
          </View>
        </View>
      ))}
    </ScrollView>
  );
}
