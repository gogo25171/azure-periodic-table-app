/* tests/resource-catalog.test.mjs
 *
 * The resource routes look a resource up by id across every provider and
 * pre-generate one detailed page per resource: pin the lookup and the paths.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const { PROVIDER_DATASETS, allResources, findResource } = loadTsModule(
  path.join(ROOT, 'src', 'lib', 'resource-catalog.ts')
);
const { absoluteUrl, isStandalonePath, resourceDetailsPath, resourcePath } = loadTsModule(
  path.join(ROOT, 'src', 'lib', 'routes.ts')
);

test('the catalog lists every provider and every resource once', () => {
  assert.deepEqual(
    PROVIDER_DATASETS.map(({ id }) => id),
    ['azure', 'aws', 'google', 'ovh', 'scaleway']
  );
  const entries = allResources();
  const ids = entries.map(({ item }) => item.id);
  assert.equal(new Set(ids).size, ids.length, 'ids must be unique across the providers');
  for (const { id } of PROVIDER_DATASETS) {
    assert.ok(entries.some(({ provider }) => provider === id), `${id} has no resource`);
  }
});

test('findResource returns the resource with its provider', () => {
  assert.equal(findResource('storage-account').provider, 'azure');
  assert.equal(findResource('aws-ec2-instance').provider, 'aws');
  assert.equal(findResource('gcp-cloud-run').provider, 'google');
  assert.equal(findResource('gcp-cloud-run').item.id, 'gcp-cloud-run');
  assert.equal(findResource('does-not-exist'), undefined);
});

test('resource paths', () => {
  assert.equal(resourcePath('storage-account'), '/resource/storage-account');
  assert.equal(resourceDetailsPath('storage-account'), '/resource/storage-account/details');
  assert.equal(resourceDetailsPath('a b'), '/resource/a%20b/details');
});

test('only the admin and the detailed pages render without the table', () => {
  assert.equal(isStandalonePath('/admin'), true);
  assert.equal(isStandalonePath('/resource/storage-account/details'), true);
  assert.equal(isStandalonePath('/resource/storage-account/details/'), true);
  assert.equal(isStandalonePath('/'), false);
  assert.equal(isStandalonePath('/resource/storage-account'), false);
  // A resource whose id is "details" still opens in the side panel.
  assert.equal(isStandalonePath('/resource/details'), false);
  assert.equal(isStandalonePath(null), false);
});

test('absoluteUrl keeps the base path of the site URL', () => {
  assert.equal(absoluteUrl('/resource/x/details', 'https://example.com'), 'https://example.com/resource/x/details');
  assert.equal(
    absoluteUrl('/resource/x/details', 'https://example.com/periodic-table/'),
    'https://example.com/periodic-table/resource/x/details'
  );
  assert.equal(absoluteUrl('/', 'https://example.com/'), 'https://example.com/');
});
