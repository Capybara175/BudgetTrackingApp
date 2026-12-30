const lower = (text: string) => text.normalize('NFC').toLowerCase();

/** Lower case and without accents, so that "Ñ" becomes "n". Also used to sort names. */
export const plainText = (text: string) => lower(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/**
 * Returns a test for texts that contain `search`, ignoring case. Typing "n" also finds "ñ", but
 * typing "ñ" finds only "ñ". Done in JavaScript because SQLite only ignores case for A to Z.
 */
export function textMatcher(search: string): (text: string) => boolean {
  const wanted = lower(search.trim());
  const comparable = plainText(wanted) === wanted ? plainText : lower;
  return (text) => comparable(text).includes(wanted);
}
