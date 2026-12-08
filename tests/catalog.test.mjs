/* tests/catalog.test.mjs
 *
 * `src/lib/catalog.ts` is what the MCP server answers coding agents with: the
 * ranking and the private endpoint mapping are pinned here.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const {
  catalog,
  findResource,
  getPrivateEndpoints,
  normalize,
  providerIds,
  providerName,
  searchCatalog,
} = loadTsModule(path.join(ROOT, 'src', 'lib', 'catalog.ts'));

test('the catalog covers every provider', () => {
  assert.deepEqual([...providerIds].sort(), ['aws', 'azure', 'google', 'ovh', 'scaleway']);
  for (const provider of providerIds) {
    assert.ok(
      catalog.some((entry) => entry.provider === provider),
      `no resource for ${provider}`
    );
    assert.notEqual(providerName(provider), '');
  }
});

test('normalize folds case and punctuation', () => {
  assert.equal(normalize('Microsoft.Storage/storageAccounts'), 'microsoft storage storageaccounts');
  assert.equal(normalize(undefined), '');
});

test('an empty query returns nothing', () => {
  assert.deepEqual(searchCatalog('  ').matches, []);
});

test('an exact id ranks first', () => {
  const [first] = catalog;
  const { matches } = searchCatalog(first.item.id);
  assert.equal(matches[0].item.id, first.item.id);
});

test('a search can be restricted to one provider', () => {
  const { matches, total } = searchCatalog('storage', { provider: 'aws', limit: 30 });
  assert.ok(total > 0, 'no AWS storage resource found');
  assert.ok(matches.every((entry) => entry.provider === 'aws'));
});

test('the provider name is searchable alongside the product', () => {
  const { matches } = searchCatalog('scaleway database', { limit: 30 });
  assert.ok(matches.length > 0);
  assert.ok(matches.every((entry) => entry.provider === 'scaleway'));
});

test('the limit caps the matches, not the total', () => {
  const result = searchCatalog('a', { limit: 2 });
  assert.equal(result.matches.length, 2);
  assert.ok(result.total >= 2);
});

test('findResource resolves ids across providers', () => {
  for (const provider of providerIds) {
    const entry = catalog.find((candidate) => candidate.provider === provider);
    assert.equal(findResource(entry.item.id)?.provider, provider);
  }
  assert.equal(findResource('does-not-exist'), undefined);
});

test('private endpoints are read from dnsConfiguration', () => {
  const item = {
    dnsConfiguration: {
      commercial: {
        subresourceNames: ['blob'],
        privateDnsZoneNames: ['privatelink.blob.core.windows.net'],
        publicDnsForwarderNames: ['blob.core.windows.net'],
      },
      china: { subresourceNames: [], privateDnsZoneNames: [], publicDnsForwarderNames: [] },
    },
  };
  assert.deepEqual(getPrivateEndpoints(item), {
    clouds: {
      Commercial: [
        {
          groups: ['blob'],
          zones: ['privatelink.blob.core.windows.net'],
          forwarders: ['blob.core.windows.net'],
        },
      ],
    },
    target: undefined,
    related: false,
    note: undefined,
    source: 'catalog',
  });
  assert.equal(getPrivateEndpoints({}), undefined);
});

test('Azure resources get their private endpoint zones from the Microsoft snapshot', () => {
  const storage = findResource('storage-account');
  const info = getPrivateEndpoints(storage.item);
  assert.equal(info.source, 'microsoft');
  assert.ok(info.clouds.Commercial.some((record) => record.zones.includes('privatelink.blob.core.windows.net')));
});
