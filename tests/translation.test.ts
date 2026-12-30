import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';

import { ERRORS, FILIPINO } from '../src/domain/filipino.ts';
import { NotFoundError, ValidationError } from '../src/domain/errors.ts';
import { translateError, translator } from '../src/domain/translate.ts';

const root = join(import.meta.dirname, '..');
const parse = (path: string) =>
  ts.createSourceFile(path, readFileSync(join(root, path), 'utf8'), ts.ScriptTarget.Latest, true);
const filesIn = (folder: string) => readdirSync(join(root, folder)).map((name) => `${folder}/${name}`);

function visit(node: ts.Node, see: (node: ts.Node) => void) {
  see(node);
  node.forEachChild((child) => visit(child, see));
}

const at = (node: ts.Node) => {
  const file = node.getSourceFile();
  return `${file.fileName}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${node.getText().trim()}`;
};

/** The text with {0}, {1}... where values go. */
const textOf = (node: ts.Node): string | null => {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((span, i) => `{${i}}${span.literal.text}`).join('');
  return null;
};
const slots = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

test('every translation fills in the same values as the English text', () => {
  for (const [english, filipino] of Object.entries({ ...FILIPINO, ...ERRORS })) {
    assert.ok(filipino.trim(), english);
    assert.deepEqual(slots(filipino), slots(english), english);
  }
});

test('no screen has text that is not translated', () => {
  const isWords = (text: string | null) => text !== null && /[A-Za-z]{2}/.test(text.replace(/\{\w+\}/g, ''));
  const SHOWN = new Set(['title', 'placeholder', 'accessibilityLabel', 'accessibilityHint']);
  const found: string[] = [];
  for (const path of [...filesIn('src/ui'), 'App.tsx']) {
    visit(parse(path), (node) => {
      if (ts.isJsxText(node) && isWords(node.text)) found.push(at(node));
      const isShown =
        (ts.isJsxExpression(node) && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) ||
        (ts.isJsxAttribute(node) && SHOWN.has(node.name.getText())) ||
        (ts.isPropertyAssignment(node) && node.name.getText() === 'label') ||
        (ts.isReturnStatement(node) && node.expression !== undefined && textOf(node.expression) !== null) ||
        (ts.isCallExpression(node) && /^(set(Message|Problem)|Alert\.alert)$/.test(node.expression.getText()));
      if (!isShown) return;
      const look = (part: ts.Node): void => {
        // Inside `t(...)` the type check makes sure that a translation exists.
        if (ts.isCallExpression(part) && part !== node) return;
        if (ts.isPropertyAssignment(part) && part.name.getText() === 'style') return;
        if (ts.isJsxElement(part) || ts.isJsxSelfClosingElement(part) || ts.isBinaryExpression(part)) return;
        if (isWords(textOf(part))) found.push(at(part));
        part.forEachChild(look);
      };
      node.forEachChild(look);
    });
  }
  assert.deepEqual([...new Set(found)], []);
});

test('every error message has a translation', () => {
  const INTERNAL = new Set([
    'Undo the trial restore', 'Import plan is incomplete', 'Could not generate an id', 'Settings row is missing', 'Unsupported currency code', 'Unknown display setting',
    'Budget Tracker',
  ]);
  const missing: string[] = [];
  let count = 0;
  for (const path of [...filesIn('src/domain'), ...filesIn('src/repositories'), ...filesIn('src/files'), ...filesIn('src/reminders')]) {
    if (path.endsWith('filipino.ts')) continue;
    visit(parse(path), (node) => {
      const text = textOf(node);
      if (text === null || !/^[A-Z][a-z-]* /.test(text) || INTERNAL.has(text)) return;
      if (ts.isTypeNode(node.parent)) return;
      // The type check already makes sure that this has a translation.
      if (ts.isCallExpression(node.parent) && node.parent.expression.getText() === 't') return;
      count += 1;
      if (translateError(text, 'fil') === text) missing.push(at(node));
    });
  }
  assert.ok(count > 70, `only ${count} messages were found`);
  assert.deepEqual(missing, []);
});

test('no screen formats an amount by itself, except to fill in a field', () => {
  const found: string[] = [];
  for (const path of filesIn('src/ui')) {
    visit(parse(path), (node) => {
      if (!ts.isCallExpression(node) || node.expression.getText() !== 'formatAmount') return;
      let up: ts.Node = node;
      while (up.parent && !ts.isJsxExpression(up)) up = up.parent;
      // What happens on a tap can fill in a field. Everything else in an element is shown.
      const isHandler = ts.isJsxAttribute(up.parent ?? up) && /^on[A-Z]/.test((up.parent as ts.JsxAttribute).name.getText());
      if (ts.isJsxExpression(up) && !isHandler) found.push(at(node));
    });
  }
  assert.deepEqual(found, []);
});

test('text is filled in and English stays as it is', () => {
  assert.equal(translator('en')('Delete {what}?', { what: 'x' }), 'Delete x?');
  assert.notEqual(translator('fil')('Cancel'), 'Cancel');
  assert.match(translator('fil')('Delete {what}?', { what: '$& {what}' }), /\$& \{what\}/); // Names are never read as patterns.
});

test('errors are translated with their values, line by line', () => {
  const error = new ValidationError([
    { field: 'a', message: 'Choose a category' },
    { field: 'b', message: 'This currency has at most 2 decimal places' },
    { field: 'c', message: 'Row 7: Choose an income category' },
  ]);
  assert.equal(translateError(error.message, 'en'), error.message);
  const lines = translateError(error.message, 'fil').split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], ERRORS['Choose a category']);
  assert.match(lines[1] ?? '', /2/);
  assert.match(lines[2] ?? '', /7/);
  assert.doesNotMatch(lines[2] ?? '', /Choose|Row/);
  assert.doesNotMatch(translateError(new NotFoundError('savings goal').message, 'fil'), /savings goal/);
  assert.equal(translateError('disk I/O error', 'fil'), 'disk I/O error');
});
