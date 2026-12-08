/* tests/keyboard.test.mjs
 *
 * `/` focuses the search box (src/components/search.tsx). The shortcut must not
 * fire while the visitor types a slash in a field, nor with a modifier held.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const { isTypingTarget, isSearchShortcut } = loadTsModule(
  path.join(ROOT, 'src', 'lib', 'keyboard.ts')
);

const key = (overrides = {}) => ({
  key: '/',
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  target: { tagName: 'BODY' },
  ...overrides,
});

test('fields and editable content count as typing targets', () => {
  assert.equal(isTypingTarget({ tagName: 'INPUT' }), true);
  assert.equal(isTypingTarget({ tagName: 'textarea' }), true);
  assert.equal(isTypingTarget({ tagName: 'SELECT' }), true);
  assert.equal(isTypingTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isTypingTarget({ tagName: 'A' }), false);
  assert.equal(isTypingTarget(null), false);
});

test('a bare slash outside a field is the search shortcut', () => {
  assert.equal(isSearchShortcut(key()), true);
});

test('the shortcut stays off in a field, with a modifier or for another key', () => {
  assert.equal(isSearchShortcut(key({ target: { tagName: 'INPUT' } })), false);
  assert.equal(isSearchShortcut(key({ ctrlKey: true })), false);
  assert.equal(isSearchShortcut(key({ metaKey: true })), false);
  assert.equal(isSearchShortcut(key({ altKey: true })), false);
  assert.equal(isSearchShortcut(key({ key: 'a' })), false);
});
