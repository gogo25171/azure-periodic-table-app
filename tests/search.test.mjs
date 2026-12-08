/* tests/search.test.mjs
 *
 * The search box greys out the tiles that do not match (src/components/column.tsx)
 * and the table shows an empty state when nothing matches at all
 * (src/components/periodic-table.tsx). Both use src/lib/search.ts.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const { matchesSearch, hasSearchMatch } = loadTsModule(
  path.join(ROOT, 'src', 'lib', 'search.ts')
);

const storage = { name: 'Storage Account', slug: 'st' };
const vm = { name: 'Virtual Machine', slug: 'vm' };

test('an empty search matches every resource', () => {
  assert.equal(matchesSearch(storage, ''), true);
});

test('the search looks into the name and the naming prefix, ignoring case', () => {
  assert.equal(matchesSearch(storage, 'storage'), true);
  assert.equal(matchesSearch(storage, 'ACCOUNT'), true);
  assert.equal(matchesSearch(vm, 'vm'), true);
  assert.equal(matchesSearch(vm, 'storage'), false);
});

test('the table has a match as long as one resource matches', () => {
  const columns = [{ items: [storage] }, { items: [vm] }];
  assert.equal(hasSearchMatch(columns, 'machine'), true);
  assert.equal(hasSearchMatch(columns, ''), true);
  assert.equal(hasSearchMatch(columns, 'kubernetes'), false);
  assert.equal(hasSearchMatch([], ''), false);
});
