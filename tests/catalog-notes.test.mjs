/* tests/catalog-notes.test.mjs
 *
 * The lifecycle and naming source fields imported from upstream, as the
 * sidebar reads them.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const { isRetired, lifecycleStatus, describeNamingSource, AVM_NAMING_URL, CAF_ABBREVIATIONS_URL } =
  loadTsModule(path.join(ROOT, 'src', 'lib', 'catalog-notes.ts'));
const { columns } = loadTsModule(path.join(ROOT, 'src', 'app', 'data', 'azure.ts'));
const items = columns.flatMap((column) => column.items);

test('retired and discontinued services are told apart from planned retirements', () => {
  assert.equal(lifecycleStatus('Retired October 1, 2026.'), 'retired');
  assert.equal(lifecycleStatus('Discontinued. Stretch Database was discontinued in July 2024.'), 'retired');
  assert.equal(lifecycleStatus('Retiring January 31, 2027. Use template specs.'), 'notice');
  assert.equal(lifecycleStatus('Legacy cluster type. Check the HDInsight version matrix.'), 'notice');
  assert.equal(lifecycleStatus(''), null);
  assert.equal(lifecycleStatus(undefined), null);
  assert.equal(isRetired('Retiring soon'), false);
});

test('every Azure lifecycle notice gets a status', () => {
  const withLifecycle = items.filter((item) => item.lifecycle);
  assert.ok(withLifecycle.length > 0);
  for (const item of withLifecycle) {
    assert.ok(lifecycleStatus(item.lifecycle), `${item.id} has no status`);
  }
});

test('naming sources link to their reference page', () => {
  assert.deepEqual(describeNamingSource('Azure Verified Modules naming utility v0.3.0'), {
    kind: 'avm',
    label: 'Azure Verified Modules naming utility v0.3.0',
    href: AVM_NAMING_URL,
  });
  assert.equal(describeNamingSource('Cloud Adoption Framework').href, CAF_ABBREVIATIONS_URL);
  assert.deepEqual(describeNamingSource('Directory abbreviation'), {
    kind: 'catalog',
    label: 'Directory abbreviation',
  });
  assert.equal(describeNamingSource(''), null);
});

test('every Azure naming source is a known one', () => {
  for (const item of items.filter((entry) => entry.namingSource)) {
    assert.notEqual(describeNamingSource(item.namingSource).kind, 'other', item.id);
  }
});
