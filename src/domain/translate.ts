import { ERRORS, FILIPINO } from './filipino.ts';
import type { Language } from './types.ts';

/** English text that has a translation. */
export type TextKey = keyof typeof FILIPINO;

type Slots<Text> = Text extends `${string}{${infer Name}}${infer Rest}` ? Name | Slots<Rest> : never;

/** Text without values to fill in. */
export type PlainText = { [Key in TextKey]: [Slots<Key>] extends [never] ? Key : never }[TextKey];

/** The type check asks for exactly the values that the text needs. */
export type Translate = <Key extends TextKey>(
  text: Key,
  ...values: [Slots<Key>] extends [never] ? [] : [Record<Slots<Key>, string | number>]
) => string;

const SLOT = /\{(\w+)\}/g;

/** In one pass, so that a name typed by the user is never read as a value to fill in. */
const fill = (text: string, values: Record<string, string | number> = {}) =>
  text.replace(SLOT, (slot, name: string) => String(values[name] ?? slot));

const TRANSLATORS: Record<Language, Translate> = {
  en: (text, ...[values]) => fill(text, values),
  fil: (text, ...[values]) => fill(FILIPINO[text], values),
};

export const translator = (language: Language): Translate => TRANSLATORS[language];

const escapePattern = (text: string) => text.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');

const ERROR_PATTERNS = Object.entries(ERRORS)
  .filter(([english]) => english.includes('{'))
  .map(([english, filipino]) => ({
    names: [...english.matchAll(SLOT)].map(([, name = '']) => name),
    pattern: new RegExp(`^${english.split(/\{\w+\}/).map(escapePattern).join('(.+?)')}$`),
    filipino,
  }));

const lookUp = (table: Readonly<Record<string, string>>, text: string) =>
  Object.hasOwn(table, text) ? table[text] : undefined;

function translateLine(line: string): string {
  const exact = lookUp(ERRORS, line);
  if (exact !== undefined) return exact;
  for (const { names, pattern, filipino } of ERROR_PATTERNS) {
    const match = pattern.exec(line);
    if (!match) continue;
    // A value can be a word such as "account", or the message about one row of a file.
    const values = names.map((name, index) => {
      const value = match[index + 1] ?? '';
      return [name, lookUp(FILIPINO, value) ?? translateLine(value)];
    });
    return fill(filipino, Object.fromEntries(values));
  }
  return line;
}

/** One error can hold several messages, each on its own line. Unknown ones stay in English. */
export const translateError = (message: string, language: Language) =>
  language === 'en' ? message : message.split('\n').map(translateLine).join('\n');
