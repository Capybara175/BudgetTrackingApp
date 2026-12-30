import { useEffect, useRef, useState } from 'react';
import { Button, ScrollView, Text, TextInput, View, type ScrollViewInstance } from 'react-native';

import type { Database } from '../db/database.ts';
import type { Category, TransactionType } from '../domain/types.ts';
import { createCategoriesRepository } from '../repositories/categories.ts';
import { alertProblem, confirmDelete, labelOf, messageOf, Options, styles } from './shared.tsx';

export function CategoriesScreen({ db }: { db: Database }) {
  const [repository] = useState(() => createCategoriesRepository(db));
  const [categories, setCategories] = useState<Category[]>([]);
  const [type, setType] = useState<TransactionType>('expense');
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<Category | null>(null);
  const [problem, setProblem] = useState('');
  const scroll = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    let active = true;
    repository.list().then(
      (list) => {
        if (active) setCategories(list);
      },
      (error: unknown) => {
        if (active) setProblem(messageOf(error));
      },
    );
    return () => {
      active = false;
    };
  }, [repository]);

  function reset() {
    setProblem('');
    setRenaming(null);
    setName('');
  }

  // A double tap cannot add twice, because the second one is refused as a duplicate name.
  async function save() {
    try {
      if (renaming) await repository.rename(renaming.id, name);
      else await repository.create({ name, type });
      reset();
      setCategories(await repository.list());
    } catch (error) {
      setProblem(messageOf(error));
    }
  }

  /** Leaves the form alone, so that acting on one item does not discard what is being typed. */
  async function runOnItem(action: () => Promise<void>) {
    try {
      await action();
      setCategories(await repository.list());
    } catch (error) {
      alertProblem(error);
    }
  }

  const remove = (id: string) =>
    runOnItem(async () => {
      await repository.delete(id);
      if (renaming?.id === id) reset();
    });

  return (
    <ScrollView
      ref={scroll}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <Options
        options={[
          { value: 'expense', label: 'expense' },
          { value: 'income', label: 'income' },
        ]}
        selected={type}
        onSelect={(value) => {
          setType(value);
          reset();
        }}
      />
      <Text style={styles.heading}>{renaming ? `Rename ${renaming.name}` : `New ${type} category`}</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel="Category name"
        placeholder="Name"
        value={name}
        onChangeText={setName}
      />
      {problem ? (
        <Text style={styles.problem} accessibilityRole="alert">
          {problem}
        </Text>
      ) : null}
      <Button title={renaming ? 'Save name' : 'Add category'} onPress={() => void save()} />
      {renaming ? <Button title="Cancel" onPress={reset} /> : null}

      {categories
        .filter((category) => category.type === type)
        .map((category) => (
          <View key={category.id} style={styles.item}>
            <Text>{labelOf(category)}</Text>
            <View style={styles.row}>
              <Button
                title="Rename"
                onPress={() => {
                  setProblem('');
                  setRenaming(category);
                  setName(category.name);
                  scroll.current?.scrollTo({ y: 0 });
                }}
              />
              <Button
                title={category.isArchived ? 'Restore' : 'Archive'}
                onPress={() => void runOnItem(() => repository.setArchived(category.id, !category.isArchived))}
              />
              {category.isBuiltIn ? null : (
                <Button
                  title="Delete"
                  color="#b00020"
                  onPress={() => confirmDelete('category', () => void remove(category.id))}
                />
              )}
            </View>
          </View>
        ))}
    </ScrollView>
  );
}
