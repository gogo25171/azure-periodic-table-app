/* tests/mindmap.test.mjs
 *
 * The mindmap view regroups the provider columns by category: these tests pin
 * the grouping, the search and filter rules and the left/right split, then run
 * the grouping over the real datasets.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const { buildMindmap, splitBranches, branchWeight } = loadTsModule(
  path.join(ROOT, 'src', 'lib', 'mindmap.ts')
);
const { Categories } = loadTsModule(path.join(ROOT, 'src', 'app', 'constants.ts'));

const item = (id, category, name = id, slug = `${id}-`) => ({ id, category, name, slug });

const columns = [
  {
    items: [
      item('vm', Categories.COMPUTEANDWEB, 'Virtual machine', 'vm-'),
      item('vnet', Categories.NETWORKING, 'Virtual network', 'vnet-'),
    ],
  },
  {
    items: [
      item('app', Categories.COMPUTEANDWEB, 'App Service', 'app-'),
      item('sa', Categories.STORAGE, 'Storage account', 'st'),
    ],
  },
];

const order = [Categories.NETWORKING, Categories.COMPUTEANDWEB, Categories.DATABASES, Categories.STORAGE];

test('resources are grouped by category, in the legend order and the dataset order', () => {
  const branches = buildMindmap(columns, order);
  assert.deepEqual(
    branches.map((b) => [b.category, b.items.map((i) => i.id), b.total, b.isActive]),
    [
      [Categories.NETWORKING, ['vnet'], 1, true],
      [Categories.COMPUTEANDWEB, ['vm', 'app'], 2, true],
      [Categories.STORAGE, ['sa'], 1, true],
    ]
  );
});

test('a category missing from the legend order still shows up, at the end', () => {
  const branches = buildMindmap(columns, [Categories.STORAGE]);
  assert.deepEqual(
    branches.map((b) => b.category),
    [Categories.STORAGE, Categories.COMPUTEANDWEB, Categories.NETWORKING]
  );
});

test('the search keeps matching resources and drops the boxes left empty', () => {
  const branches = buildMindmap(columns, order, { textSearch: 'VIRTUAL' });
  assert.deepEqual(
    branches.map((b) => [b.category, b.items.map((i) => i.id), b.total]),
    [
      [Categories.NETWORKING, ['vnet'], 1],
      [Categories.COMPUTEANDWEB, ['vm'], 2],
    ]
  );
  assert.deepEqual(buildMindmap(columns, order, { textSearch: 'nothing' }), []);
});

test('the category filter keeps every box and dims the others', () => {
  const branches = buildMindmap(columns, order, { activeCategory: Categories.STORAGE });
  assert.equal(branches.length, 3);
  assert.deepEqual(
    branches.filter((b) => b.isActive).map((b) => b.category),
    [Categories.STORAGE]
  );
});

test('the split keeps the order and balances the two sides', () => {
  const weights = { a: 10, b: 2, c: 3, d: 4 };
  const [left, right] = splitBranches(Object.keys(weights), (key) => weights[key]);
  assert.deepEqual(left, ['a']);
  assert.deepEqual(right, ['b', 'c', 'd']);

  const [even1, even2] = splitBranches(['a', 'b', 'c', 'd'], () => 1);
  assert.deepEqual([even1, even2], [['a', 'b'], ['c', 'd']]);
});

test('a single box goes to the left, no box gives two empty sides', () => {
  assert.deepEqual(splitBranches(['only'], () => 5), [['only'], []]);
  assert.deepEqual(splitBranches([], () => 5), [[], []]);
});

test('branch weight grows with the number of resources', () => {
  assert.ok(branchWeight({ items: [1, 2, 3] }) > branchWeight({ items: [1] }));
});

test('every resource of every provider lands in exactly one box', () => {
  const allCategories = Object.values(Categories);
  for (const provider of ['azure', 'aws', 'google', 'ovh', 'scaleway']) {
    const data = loadTsModule(path.join(ROOT, 'src', 'app', 'data', `${provider}.ts`));
    const ids = data.columns.flatMap((column) => column.items.map((i) => i.id)).sort();
    const branches = buildMindmap(data.columns, allCategories);
    const placed = branches.flatMap((b) => b.items.map((i) => i.id)).sort();
    assert.deepEqual(placed, ids, `${provider}: resources lost or duplicated`);
    for (const branch of branches) {
      assert.ok(allCategories.includes(branch.category), `${provider}: unknown category ${branch.category}`);
    }
  }
});
