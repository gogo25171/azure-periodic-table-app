/* tests/provider-sync.test.mjs
 *
 * The files the collectors write next to the snippets (sync.json,
 * changelog.json) feed the audit, the admin dashboard and the resource sheets:
 * these tests pin the helpers that read them, and check the committed files.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadTsModule, loadDataAudit } from '../scripts/lib/load-ts.mjs';

const { asSyncFile, asChangelogFile, compareVersions, versionGap, resourceCompatibility } =
  loadTsModule(path.join(ROOT, 'src', 'lib', 'provider-sync.ts'));
const { buildSyncOverview } = loadTsModule(path.join(ROOT, 'src', 'lib', 'admin-sync.ts'));
const { auditProviders, providerDatasets, TERRAFORM_SOURCES } = loadDataAudit();

const section = (overrides = {}) => ({
  provider: {
    source: 'hashicorp/azurerm',
    namespace: 'hashicorp',
    name: 'azurerm',
    repository: 'https://github.com/hashicorp/terraform-provider-azurerm',
  },
  collectedAt: '2026-12-01T00:00:00Z',
  version: '5.16.0',
  ref: 'v5.16.0',
  changelog: { files: ['https://example.test/v5.16.0/CHANGELOG.md'], resources: 1 },
  summary: { resources: 4, failed: 1 },
  resources: {
    'storage-account': {
      type: 'azurerm_storage_account',
      changedIn: '5.10.0',
      changedAt: '2026-10-01T00:00:00Z',
    },
    'data-lake-store': { type: 'azurerm_data_lake_store', pinned: '2.99.0' },
    'openai-service': { type: 'azurerm_cognitive_account', manual: true },
    'cache-for-redis': {
      type: 'azurerm_redis_cache',
      error: 'no-example',
      lastCheckedIn: '5.15.0',
      lastCheckedAt: '2026-11-24T00:00:00Z',
      deprecated: { text: 'Use `azurerm_managed_redis`.', replacement: 'azurerm_managed_redis' },
    },
  },
  history: [],
  ...overrides,
});

const sync = { schema: 1, terraform: section() };
const changelog = {
  source: 'hashicorp/azurerm',
  ref: 'v5.16.0',
  files: ['https://example.test/v5.16.0/CHANGELOG.md'],
  resources: {
    azurerm_storage_account: {
      since: '0.1.0',
      firstSeen: '0.1.0',
      total: 3,
      changes: [
        { version: '5.16.0', date: '2026-12-03', kind: 'enhancement', text: 'c' },
        { version: '5.0.0', date: null, kind: 'breaking', text: 'b' },
        { version: '0.1.0', date: null, kind: 'feature', text: 'New resource' },
      ],
    },
    azurerm_redis_cache: { firstSeen: '1.2.0', total: 1, changes: [] },
  },
};

test('compareVersions orders releases numerically', () => {
  assert.ok(compareVersions('4.9.0', '4.10.0') < 0);
  assert.ok(compareVersions('v5.0.0', '4.99.9') > 0);
  assert.equal(compareVersions('2.26.0', '2.26.0'), 0);
});

test('versionGap tells how far behind the collected release is', () => {
  assert.equal(versionGap('5.16.0', '5.16.0'), 'current');
  assert.equal(versionGap('5.16.1', '5.16.0'), 'current');
  assert.equal(versionGap('5.16.0', '5.16.2'), 'patch');
  assert.equal(versionGap('5.14.3', '5.16.0'), 'minor');
  assert.equal(versionGap('4.50.0', '5.0.0'), 'major');
  assert.equal(versionGap(undefined, '5.0.0'), 'unknown');
  assert.equal(versionGap('5.0.0', undefined), 'unknown');
});

test('asSyncFile rejects other layouts', () => {
  assert.equal(asSyncFile(null), undefined);
  assert.equal(asSyncFile({ schema: 2, terraform: section() }), undefined);
  assert.equal(asSyncFile({ schema: 1, terraform: { resources: null } }), undefined);
  assert.equal(asSyncFile({ schema: 1, terraform: section({ history: undefined }) }), undefined);
  assert.equal(asSyncFile({ schema: 1, terraform: section({ provider: {} }) }), undefined);
  assert.equal(asSyncFile(sync), sync);
  // A file without a terraform section is valid: nothing was collected yet.
  assert.deepEqual(asSyncFile({ schema: 1 }), { schema: 1 });
  assert.equal(asChangelogFile({}), undefined);
  assert.equal(asChangelogFile({ resources: {}, files: 'x' }), undefined);
  assert.equal(asChangelogFile(changelog), changelog);
});

test('resourceCompatibility merges sync.json and changelog.json', () => {
  const info = resourceCompatibility(sync, changelog, 'storage-account', 2);
  assert.equal(info.source, 'hashicorp/azurerm');
  assert.equal(info.checkedIn, '5.16.0');
  assert.equal(info.checkedAt, '2026-12-01T00:00:00Z');
  assert.equal(info.changedIn, '5.10.0');
  assert.equal(info.since, '0.1.0');
  assert.equal(info.firstSeen, undefined);
  assert.deepEqual(
    info.changes.map((change) => change.version),
    ['5.16.0', '5.0.0']
  );
  assert.equal(info.totalChanges, 3);
  assert.equal(info.changelogUrl, 'https://example.test/v5.16.0/CHANGELOG.md');
});

test('resourceCompatibility reports the pinned release and failed collections', () => {
  assert.equal(resourceCompatibility(sync, changelog, 'data-lake-store').checkedIn, '2.99.0');

  const manual = resourceCompatibility(sync, changelog, 'openai-service');
  assert.equal(manual.manual, true);
  assert.equal(manual.checkedIn, undefined);
  assert.equal(manual.checkedAt, undefined);

  const failed = resourceCompatibility(sync, changelog, 'cache-for-redis');
  assert.equal(failed.error, 'no-example');
  assert.equal(failed.checkedIn, '5.15.0');
  assert.equal(failed.since, undefined);
  assert.equal(failed.firstSeen, '1.2.0');
  assert.equal(failed.deprecated.replacement, 'azurerm_managed_redis');

  assert.equal(resourceCompatibility(sync, changelog, 'unknown-id'), undefined);
  assert.equal(resourceCompatibility(undefined, changelog, 'storage-account'), undefined);
  // Without changelog.json the sync facts are still shown.
  assert.deepEqual(resourceCompatibility(sync, undefined, 'storage-account').changes, []);
});

test('the audit flags a provider behind its latest release, never as an error', () => {
  const findings = (latest) =>
    auditProviders({
      readSync: (provider) => (provider === 'azure' ? sync : undefined),
      latestReleases: { 'hashicorp/azurerm': latest },
    }).findings.filter((finding) => finding.rule === 'provider-version-outdated');

  assert.deepEqual(findings('5.16.0'), []);
  assert.deepEqual(
    findings('5.18.0').map((finding) => [finding.provider, finding.severity]),
    [['azure', 'info']]
  );
  assert.deepEqual(
    findings('6.0.0').map((finding) => finding.severity),
    ['warning']
  );
  // Offline (no latestReleases), the rule is skipped.
  assert.equal(
    auditProviders({ readSync: () => sync }).findings.some(
      (finding) => finding.rule === 'provider-version-outdated'
    ),
    false
  );
});

test('the audit reports deprecated resources and snippets the collector could not refresh', () => {
  const realId = providerDatasets.azure.columns[0].items[0].id;
  const terraform = section({
    resources: {
      [realId]: {
        type: 'azurerm_x',
        error: 'not-found',
        deprecated: { text: 'deprecated', replacement: 'azurerm_y' },
      },
      'not-in-the-dataset': { type: 'azurerm_z', error: 'not-found' },
    },
  });
  const findings = auditProviders({
    readSync: (provider) => (provider === 'azure' ? { schema: 1, terraform } : undefined),
  }).findings.filter((finding) => finding.provider === 'azure');

  const deprecated = findings.filter((finding) => finding.rule === 'deprecated-resource');
  assert.deepEqual(
    deprecated.map((finding) => [finding.resourceId, finding.severity]),
    [[realId, 'warning']]
  );
  assert.match(deprecated[0].message, /azurerm_y/);
  assert.deepEqual(
    findings
      .filter((finding) => finding.rule === 'snippet-not-collected')
      .map((finding) => [finding.resourceId, finding.severity]),
    [[realId, 'info']]
  );
});

test('buildSyncOverview counts the snippet coverage and keeps the runs', () => {
  const overview = buildSyncOverview({
    provider: 'azure',
    ids: ['storage-account', 'data-lake-store', 'cache-for-redis', 'openai-service', 'no-snippet'],
    terraformFiles: [
      'storage-account.tf',
      'data-lake-store.tf',
      'cache-for-redis.tf',
      'openai-service.tf',
      'gone.tf',
    ],
    sync: {
      schema: 1,
      terraform: section({
        history: [
          { collectedAt: '2026-12-01T00:00:00Z', added: [], modified: ['a'], removed: [], failed: [] },
        ],
      }),
    },
    latest: { version: '6.0.0', publishedAt: '2026-12-05T00:00:00Z' },
  });
  assert.equal(overview.collectedVersion, '5.16.0');
  assert.equal(overview.gap, 'major');
  assert.equal(overview.snippets, 4);
  assert.equal(overview.withoutSnippet, 1);
  assert.equal(overview.orphans, 1);
  assert.deepEqual(overview.failed, ['cache-for-redis']);
  assert.deepEqual(overview.manual, ['openai-service']);
  assert.deepEqual(overview.deprecated, [
    { id: 'cache-for-redis', type: 'azurerm_redis_cache', replacement: 'azurerm_managed_redis' },
  ]);
  assert.equal(overview.history.length, 1);

  const never = buildSyncOverview({
    provider: 'aws',
    ids: ['a'],
    terraformFiles: [],
    fallbackSource: 'hashicorp/aws',
  });
  assert.equal(never.source, 'hashicorp/aws');
  assert.equal(never.gap, 'unknown');
  assert.deepEqual(never.history, []);
});

test('TERRAFORM_SOURCES names the registry address of every dataset', () => {
  assert.deepEqual(Object.keys(TERRAFORM_SOURCES).sort(), Object.keys(providerDatasets).sort());
  assert.equal(TERRAFORM_SOURCES.azure, 'hashicorp/azurerm');
  assert.equal(TERRAFORM_SOURCES.ovh, 'ovh/ovh');
});

// A resource renamed or removed since the last collection stays in sync.json
// until the next weekly run: the audit skips it, so the ids are not checked here.
test('the committed sync.json and changelog.json files are readable', () => {
  for (const provider of Object.keys(providerDatasets)) {
    const directory = path.join(ROOT, 'public', provider, 'code');
    const syncPath = path.join(directory, 'sync.json');
    if (!fs.existsSync(syncPath)) continue;

    const file = asSyncFile(JSON.parse(fs.readFileSync(syncPath, 'utf8')));
    assert.ok(file?.terraform, `${provider}: sync.json has an unknown layout`);
    assert.equal(file.terraform.provider.source, TERRAFORM_SOURCES[provider]);

    const changelogPath = path.join(directory, 'changelog.json');
    if (fs.existsSync(changelogPath)) {
      const history = asChangelogFile(JSON.parse(fs.readFileSync(changelogPath, 'utf8')));
      assert.ok(history, `${provider}: changelog.json has an unknown layout`);
      for (const [type, facts] of Object.entries(history.resources)) {
        assert.ok(facts.changes.length <= facts.total, `${provider}: ${type} counts`);
      }
    }
  }
});

test('the audit skips the version rule when a release cannot be compared', () => {
  const outdated = (terraform, latest) =>
    auditProviders({
      readSync: (provider) => (provider === 'azure' ? { schema: 1, terraform } : undefined),
      latestReleases: { 'hashicorp/azurerm': latest },
    }).findings.filter((finding) => finding.rule === 'provider-version-outdated');

  // A malformed registry answer, or a run read from the default branch (no version).
  assert.deepEqual(outdated(section(), 'latest'), []);
  assert.deepEqual(outdated(section({ version: undefined }), '5.17.0'), []);
  // A patch behind is a notice, never a warning.
  assert.deepEqual(
    outdated(section(), '5.16.3').map((finding) => finding.severity),
    ['info']
  );
  // Providers without sync.json raise none of the sync rules.
  const syncRules = ['provider-version-outdated', 'deprecated-resource', 'snippet-not-collected'];
  assert.equal(
    auditProviders({ readSync: () => undefined, latestReleases: { 'hashicorp/azurerm': '9.0.0' } })
      .findings.some((finding) => syncRules.includes(finding.rule)),
    false
  );
});

test('versionGap and compareVersions tolerate malformed versions', () => {
  assert.equal(versionGap('main', '5.0.0'), 'unknown');
  assert.equal(versionGap('5.0.0', 'v5.0.0'), 'current');
  assert.equal(versionGap('5.0.0-beta1', '5.0.0'), 'current');
  assert.equal(compareVersions('nonsense', '0.0.0'), 0);
});
