/* tests/data-audit.test.mjs
 *
 * The provider datasets are the product itself: these tests are the safety net
 * that keeps a bad copy/paste from reaching the table.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadTsModule, loadDataAudit } from '../scripts/lib/load-ts.mjs';

const { auditProviders, providerDatasets } = loadDataAudit();
const { Categories } = loadTsModule(
  path.join(ROOT, 'src', 'app', 'constants.ts')
);

const iconCache = new Map();
const iconExists = (_provider, iconPath) => {
  if (!iconCache.has(iconPath)) {
    iconCache.set(
      iconPath,
      fs.existsSync(path.join(ROOT, 'public', iconPath.replace(/^\/+/, '')))
    );
  }
  return iconCache.get(iconPath);
};

const listSnippetFiles = (provider, language) => {
  const directory = path.join(ROOT, 'public', provider, 'code', language);
  return fs.existsSync(directory) ? fs.readdirSync(directory) : [];
};

const report = auditProviders({ iconExists, listSnippetFiles });
const allItems = Object.entries(providerDatasets).flatMap(([provider, data]) =>
  data.columns.flatMap((column) => column.items.map((item) => ({ provider, item })))
);

test('the datasets raise no audit error', () => {
  const errors = report.findings.filter((finding) => finding.severity === 'error');
  assert.deepEqual(
    errors.map((error) => `${error.provider}/${error.resourceId}: ${error.rule}`),
    []
  );
});

test('every provider has resources and columns', () => {
  for (const provider of report.providers) {
    assert.ok(provider.resources > 0, `${provider.provider} has no resource`);
    assert.ok(provider.columns > 0, `${provider.provider} has no column`);
  }
});

test('resource ids are unique across every provider', () => {
  const seen = new Map();
  for (const { provider, item } of allItems) {
    const previous = seen.get(item.id);
    assert.equal(
      previous,
      undefined,
      `id "${item.id}" is used by ${previous} and ${provider}`
    );
    seen.set(item.id, provider);
  }
});

test('non Azure ids carry their provider prefix', () => {
  const prefixes = { aws: 'aws-', google: 'gcp-', ovh: 'ovh-', scaleway: 'scaleway-' };
  for (const { provider, item } of allItems) {
    const prefix = prefixes[provider];
    if (!prefix) continue;
    assert.ok(
      item.id.startsWith(prefix),
      `${provider}: "${item.id}" should start with "${prefix}"`
    );
  }
});

test('categories all exist in the Categories enum', () => {
  const known = new Set(Object.values(Categories));
  for (const { provider, item } of allItems) {
    assert.ok(
      known.has(item.category),
      `${provider}/${item.id}: unknown category "${item.category}"`
    );
  }
});

test('terraform URLs point at the right provider namespace', () => {
  const namespaces = {
    azure: '/hashicorp/azurerm/',
    aws: '/hashicorp/aws/',
    google: '/hashicorp/google',
    ovh: '/ovh/ovh/',
    scaleway: '/scaleway/scaleway/',
  };
  for (const { provider, item } of allItems) {
    if (!item.terraformUrl?.includes('registry.terraform.io')) continue;
    assert.ok(
      item.terraformUrl.includes(namespaces[provider]),
      `${provider}/${item.id}: ${item.terraformUrl}`
    );
  }
});

test('every declared URL uses https', () => {
  for (const { provider, item } of allItems) {
    for (const field of ['learnUrl', 'terraformUrl', 'portalUrl', 'pricingReferenceUrl']) {
      const value = item[field];
      if (!value || value === 'Free') continue;
      assert.ok(
        value.startsWith('https://'),
        `${provider}/${item.id}: ${field} = ${value}`
      );
    }
  }
});

test('the audit reports a duplicate id when there is one', () => {
  // Feeds a synthetic provider through the same engine to prove the rule fires.
  const [firstProvider] = Object.keys(providerDatasets);
  const clone = providerDatasets[firstProvider].columns[0].items[0];
  providerDatasets.__test__ = { columns: [{ items: [clone] }] };

  try {
    const withDuplicate = auditProviders();
    const duplicate = withDuplicate.findings.find(
      (finding) => finding.rule === 'duplicate-id' && finding.resourceId === clone.id
    );
    assert.ok(duplicate, 'the duplicate-id rule did not fire');
    assert.equal(duplicate.severity, 'error');
  } finally {
    delete providerDatasets.__test__;
  }
});

test('the audit reports snippet files that match no resource id', () => {
  const [provider] = Object.keys(providerDatasets);
  const { id } = providerDatasets[provider].columns[0].items[0];
  const files = {
    terraform: [`${id}.tf`, 'renamed-resource.tf'],
    bicep: [`${id}.json`],
    arm: [],
  };

  const orphans = auditProviders({
    listSnippetFiles: (current, language) =>
      current === provider ? files[language] : [],
  }).findings.filter((finding) => finding.rule === 'orphan-snippet');

  assert.deepEqual(
    orphans.map((finding) => finding.message.match(/code\/(\S+)"/)[1]).sort(),
    // A file with the wrong extension is never read either.
    [`bicep/${id}.json`, 'terraform/renamed-resource.tf']
  );
  assert.ok(orphans.every((finding) => finding.severity === 'warning'));
  assert.ok(orphans.every((finding) => finding.provider === provider));
});

test('the snippet files on disk all belong to a resource', () => {
  const orphans = report.findings.filter(
    (finding) => finding.rule === 'orphan-snippet'
  );
  assert.deepEqual(orphans.map((finding) => finding.message), []);
});

test('a naming prefix shared on purpose is accepted, a third owner is not', () => {
  const { SHARED_SLUGS } = loadDataAudit();
  const items = providerDatasets.azure.columns.flatMap((column) => column.items);
  const sharedIds = SHARED_SLUGS.azure['vmss-'];
  assert.deepEqual(
    items.filter((item) => item.slug === 'vmss-').map((item) => item.id).sort(),
    [...sharedIds].sort()
  );
  const duplicates = (findings) =>
    findings.filter((finding) => finding.rule === 'duplicate-slug' && finding.provider === 'azure');
  assert.deepEqual(duplicates(report.findings).map((finding) => finding.message), []);

  const intruder = { ...items[0], id: 'vmss-intruder', slug: 'vmss-' };
  providerDatasets.azure.columns.push({ items: [intruder] });
  try {
    const [finding] = duplicates(auditProviders().findings);
    assert.match(finding.message, /"vmss-" is shared by 3 resources/);
  } finally {
    providerDatasets.azure.columns.pop();
  }
});

test('the audit reports a price mapping that matches no resource', () => {
  const catalog = loadTsModule(path.join(ROOT, 'src', 'lib', 'price-catalog.ts'));
  catalog.PRICE_MAPPED_IDS.scaleway.push('scaleway-renamed-resource');
  try {
    const orphan = auditProviders().findings.find(
      (finding) => finding.rule === 'orphan-price-mapping'
    );
    assert.ok(orphan, 'the orphan-price-mapping rule did not fire');
    assert.equal(orphan.severity, 'error');
    assert.equal(orphan.provider, 'scaleway');
    assert.equal(orphan.resourceId, 'scaleway-renamed-resource');
  } finally {
    catalog.PRICE_MAPPED_IDS.scaleway.pop();
  }
});

test('the audit lists resources without a price mapping as notices only', () => {
  const unmapped = report.findings.filter((finding) => finding.rule === 'no-price-mapping');
  assert.ok(unmapped.length > 0);
  assert.ok(unmapped.every((finding) => finding.severity === 'info'));
  const ids = new Set(unmapped.map((finding) => finding.resourceId));
  assert.ok(ids.has('storsimple'), 'an Azure resource without mapping is listed');
  assert.ok(!ids.has('key-vault'), 'a mapped resource is not listed');
  assert.ok(!ids.has('resource-group'), 'a free resource counts as covered');
});
