import { Directory, File, Paths } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';
import { Platform } from 'react-native';

const MAX_BYTES = 50 * 1024 * 1024;

/** File apps do not agree on how to label these, so each kind accepts its common labels. */
const PICKER_TYPES = {
  csv: ['text/csv', 'text/comma-separated-values', 'application/csv', 'application/vnd.ms-excel', 'text/plain'],
  json: ['application/json', 'text/plain', 'application/octet-stream'],
};
const SHARE_TYPE = { csv: 'text/csv', json: 'application/json' };
type Kind = keyof typeof SHARE_TYPE;

const exportsDirectory = () => new Directory(Paths.cache, 'exports');

/** Removes exported copies, which hold the user's finances as readable text. */
export function deleteExports(): void {
  const directory = exportsDirectory();
  if (directory.exists) directory.delete();
}

/** Opens the system share sheet, where the user chooses where the file goes. */
export async function shareFile(kind: Kind, name: string, text: string): Promise<void> {
  deleteExports();
  const directory = exportsDirectory();
  directory.create({ intermediates: true });
  const file = new File(directory, `${name}.${kind}`);
  await file.write(text);
  await shareAsync(file.uri, { mimeType: SHARE_TYPE[kind], dialogTitle: file.name });
  // On Android the receiving app may still be reading, so there the copy goes on the next visit.
  if (Platform.OS === 'ios') deleteExports();
}

/**
 * Lets the user choose a file and returns its bytes, or null if they cancel. Bytes rather than
 * text, because iOS guesses the encoding when a file is not UTF-8.
 */
export async function pickFile(kind: Kind): Promise<Uint8Array | null> {
  const { result: file } = await File.pickFileAsync({ mimeTypes: PICKER_TYPES[kind] });
  if (!file) return null;
  try {
    if (file.size > MAX_BYTES) throw new Error('This file is too large');
    return await file.bytes();
  } finally {
    // iOS hands over a temporary copy. On Android this is the user's own file: never delete it.
    if (Platform.OS === 'ios') file.delete();
  }
}
