import { Directory, File, Paths } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';
import { Platform } from 'react-native';

import { decodeCsv } from '../domain/csv.ts';

const MAX_BYTES = 10 * 1024 * 1024;

/** Some file apps label CSV files as spreadsheets or plain text. */
const CSV_TYPES = ['text/csv', 'text/comma-separated-values', 'application/csv', 'application/vnd.ms-excel', 'text/plain'];

const exportsDirectory = () => new Directory(Paths.cache, 'exports');

/** Removes exported copies, which hold the user's finances as readable text. */
export function deleteExports(): void {
  const directory = exportsDirectory();
  if (directory.exists) directory.delete();
}

/** Opens the system share sheet, where the user chooses where the file goes. */
export async function shareCsv(name: string, text: string): Promise<void> {
  deleteExports();
  const directory = exportsDirectory();
  directory.create({ intermediates: true });
  const file = new File(directory, name);
  await file.write(text);
  await shareAsync(file.uri, { mimeType: 'text/csv', dialogTitle: name });
  // On Android the receiving app may still be reading, so there the copy goes on the next visit.
  if (Platform.OS === 'ios') deleteExports();
}

/** Lets the user choose a file and returns its text, or null if they cancel. */
export async function pickCsv(): Promise<string | null> {
  const { result: file } = await File.pickFileAsync({ mimeTypes: CSV_TYPES });
  if (!file) return null;
  try {
    if (file.size > MAX_BYTES) throw new Error('This file is too large to import');
    // Not `file.text()`: on iOS that guesses the encoding when the file is not UTF-8.
    return decodeCsv(await file.bytes());
  } finally {
    // iOS hands over a temporary copy. On Android this is the user's own file: never delete it.
    if (Platform.OS === 'ios') file.delete();
  }
}
