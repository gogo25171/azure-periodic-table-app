/* tests/views.test.mjs
 *
 * The view selector of the toolbar: the declared views, the value accepted
 * back from localStorage, the labels every view needs (its icon is enforced by
 * the Record type of view-switcher.tsx) and the search rule all the views share.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const { VIEW_MODES, DEFAULT_VIEW_MODE, isViewMode, matchesSearch } = loadTsModule(
  path.join(ROOT, 'src', 'lib', 'views.ts')
);
const { dictionaries, LANGUAGES } = loadTsModule(
  path.join(ROOT, 'src', 'i18n', 'dictionaries.ts')
);

test('the table stays the default view', () => {
  assert.deepEqual([...VIEW_MODES], ['table', 'mindmap']);
  assert.equal(DEFAULT_VIEW_MODE, 'table');
  assert.ok(VIEW_MODES.includes(DEFAULT_VIEW_MODE));
});

test('only the declared views are accepted from localStorage', () => {
  assert.equal(isViewMode('mindmap'), true);
  assert.equal(isViewMode('table'), true);
  assert.equal(isViewMode('list'), false);
  assert.equal(isViewMode(''), false);
  assert.equal(isViewMode(null), false);
  assert.equal(isViewMode(undefined), false);
});

test('every view has a label in every language', () => {
  for (const view of VIEW_MODES) {
    for (const language of LANGUAGES) {
      const label = dictionaries[language][`view.${view}`];
      assert.ok(label && label.trim(), `view.${view} is missing in ${language}`);
    }
  }
});

test('the search matches the name or the naming prefix, case-insensitively', () => {
  assert.equal(matchesSearch({ name: 'Storage account', slug: 'st' }, 'ST'), true);
  assert.equal(matchesSearch({ name: 'Virtual machine', slug: 'vm-' }, 'vm-'), true);
  assert.equal(matchesSearch({ name: 'Virtual machine', slug: 'vm-' }, 'MACHINE'), true);
  assert.equal(matchesSearch({ name: 'Virtual machine', slug: 'vm-' }, 'kube'), false);
  assert.equal(matchesSearch({ name: 'Anything', slug: 'x' }, ''), true);
});
