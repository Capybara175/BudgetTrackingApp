import { ValidationError } from './errors.ts';

const BYTE_ORDER_MARK = '\uFEFF';

/** Comma-separated with CRLF line ends. The byte order mark makes Excel read accents correctly. */
export function toCsv(rows: readonly (readonly string[])[]): string {
  const cell = (text: string) => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
  return BYTE_ORDER_MARK + rows.map((row) => `${row.map(cell).join(',')}\r\n`).join('');
}

/** Refuses other encodings, such as Excel's plain "CSV", which would import garbled names. */
export function decodeCsv(bytes: Uint8Array): string {
  const text = new TextDecoder().decode(bytes);
  // The decoder puts this character wherever the bytes are not valid UTF-8.
  if (text.includes('\uFFFD')) {
    throw new ValidationError([{ field: 'file', message: 'Save the file as "CSV UTF-8" and try again' }]);
  }
  return text;
}

/** Broken quoting is an error, because guessing could shift values into the wrong columns. */
export function parseCsv(text: string): string[][] {
  const source = text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  // One cell and what ends it: a comma, a line break or the end of the file.
  const pattern = /(?:"((?:[^"]|"")*)"|([^",\r\n][^,\r\n]*)?)(,|\r\n|\n|\r|$)/y;
  while (pattern.lastIndex < source.length || row.length > 0) {
    const match = pattern.exec(source);
    if (!match) {
      throw new ValidationError([{ field: 'file', message: `The quotation marks in row ${rows.length + 1} do not match` }]);
    }
    const [, quoted, plain = '', end] = match;
    row.push(quoted === undefined ? plain : quoted.replaceAll('""', '"'));
    if (end !== ',') {
      rows.push(row);
      row = [];
    }
  }
  return rows;
}

/**
 * Spreadsheets run a cell that starts with one of these characters as a formula, so exported text
 * gets a leading apostrophe. Text that already starts with an apostrophe gets one too, so that
 * `unprotectText` can always restore the original.
 */
const RISKY_START = /^[=+\-@\t\r']/;

export const protectText = (text: string) => (RISKY_START.test(text) ? `'${text}` : text);

export const unprotectText = (text: string) =>
  text.startsWith("'") && RISKY_START.test(text.slice(1)) ? text.slice(1) : text;
