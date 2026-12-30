import { memo } from 'react';
import { View } from 'react-native';

import type { Transaction } from '../domain/types.ts';
import { useDisplay } from './display.tsx';
import { Button, Text } from './elements.tsx';

interface Props {
  transaction: Transaction;
  category: string | undefined;
  account: string | undefined;
  onEdit(transaction: Transaction): void;
  onDelete(transaction: Transaction): void;
}

/** Drawn again only when its own values change, which keeps a long list smooth. */
export const TransactionRow = memo(function TransactionRow({ transaction, category, account, onEdit, onDelete }: Props) {
  const { t, money, confirmDelete, styles } = useDisplay();
  return (
    <View style={[styles.item, styles.listItem]}>
      <Text>
        {transaction.transactionDate} · {category}
        {account ? ` · ${account}` : ''}
      </Text>
      <Text>
        {transaction.type === 'income' ? '+' : '-'}
        {money(transaction.amountMinor, transaction.currencyCode)} {transaction.currencyCode}
      </Text>
      {transaction.note ? <Text>{transaction.note}</Text> : null}
      <View style={styles.row}>
        <Button title={t('Edit')} onPress={() => onEdit(transaction)} />
        <Button title={t('Delete')} isDanger onPress={() => confirmDelete('transaction', () => onDelete(transaction))} />
      </View>
    </View>
  );
});
