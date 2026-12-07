/* tests/category-subtitles.test.mjs
 *
 * Every category carries a one-line subtitle (mindmap boxes, legend tooltips),
 * in every language, and the French one is a real translation.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const { dictionaries, LANGUAGES } = loadTsModule(
  path.join(ROOT, 'src', 'i18n', 'dictionaries.ts')
);
const { Categories } = loadTsModule(path.join(ROOT, 'src', 'app', 'constants.ts'));

test('every category has a subtitle in every language', () => {
  for (const category of Object.values(Categories)) {
    const key = `categorySubtitle.${category}`;
    for (const language of LANGUAGES) {
      assert.ok(dictionaries[language][key]?.trim(), `${language}: missing "${key}"`);
    }
  }
});

test('subtitles fit on one line', () => {
  for (const language of LANGUAGES) {
    for (const [key, value] of Object.entries(dictionaries[language])) {
      if (!key.startsWith('categorySubtitle.')) continue;
      assert.ok(!value.includes('\n'), `${language}: "${key}" spans several lines`);
      assert.ok(value.length <= 50, `${language}: "${key}" is too long (${value.length})`);
    }
  }
});

test('French subtitles are translated', () => {
  for (const category of Object.values(Categories)) {
    const key = `categorySubtitle.${category}`;
    assert.notEqual(dictionaries.fr[key], dictionaries.en[key], `"${key}" is not translated`);
  }
});

test('no subtitle is left without its category', () => {
  const categories = new Set(Object.values(Categories));
  for (const key of Object.keys(dictionaries.en)) {
    if (!key.startsWith('categorySubtitle.')) continue;
    assert.ok(categories.has(key.slice('categorySubtitle.'.length)), `"${key}" has no category`);
  }
});
