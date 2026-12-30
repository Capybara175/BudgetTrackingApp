import { memo } from 'react';
import { Button, Text, View } from 'react-native';

import { formatAmount } from '../domain/money.ts';
import type { Transaction } from '../domain/types.ts';
import { confirmDelete, styles } from './shared.tsx';

interface Props {
  transaction: Transaction;
  category: string | undefined;
  account: string | undefined;
  onEdit(transaction: Transaction): void;
  onDelete(transaction: Transaction): void;
}

/** Drawn again only when its own values change, which keeps a long list smooth. */
export const TransactionRow = memo(function TransactionRow({ transaction, category, account, onEdit, onDelete }: Props) {
  return (
    <View style={[styles.item, styles.listItem]}>
      <Text>
        {transaction.transactionDate} · {category}
        {account ? ` · ${account}` : ''}
      </Text>
      <Text>
        {transaction.type === 'income' ? '+' : '-'}
        {formatAmount(transaction.amountMinor, transaction.currencyCode)} {transaction.currencyCode}
      </Text>
      {transaction.note ? <Text>{transaction.note}</Text> : null}
      <View style={styles.row}>
        <Button title="Edit" onPress={() => onEdit(transaction)} />
        <Button title="Delete" color="#b00020" onPress={() => confirmDelete('transaction', () => onDelete(transaction))} />
      </View>
    </View>
  );
});
