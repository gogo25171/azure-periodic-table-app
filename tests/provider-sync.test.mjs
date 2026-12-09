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

const {
  SYNC_SCHEMA,
  asSyncFile,
  asChangelogFile,
  compareVersions,
  versionGap,
  resourceCompatibility,
  codeSpans,
} =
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

test('SYNC_SCHEMA matches the schema the Python collector writes', () => {
  const python = fs.readFileSync(path.join(ROOT, 'python', 'collector_common.py'), 'utf8');
  assert.equal(Number(python.match(/^SYNC_SCHEMA = (\d+)/m)?.[1]), SYNC_SCHEMA);
});

test('compareVersions compares each part, not the strings', () => {
  assert.ok(compareVersions('1.10.0', '1.9.9') > 0);
  assert.ok(compareVersions('1.0.10', '1.0.9') > 0);
  assert.ok(compareVersions('2.0.0', '10.0.0') < 0);
  assert.equal(compareVersions('v1.2.3', '1.2.3'), 0);
  // Only the numeric core counts: a suffix does not order releases.
  assert.equal(compareVersions('1.2.3-beta', '1.2.3'), 0);
  assert.equal(Math.sign(compareVersions('1.2.3', '1.2.4')), -Math.sign(compareVersions('1.2.4', '1.2.3')));
});

test('versionGap reports the largest part that differs', () => {
  assert.equal(versionGap('4.9.9', '5.0.0'), 'major');
  assert.equal(versionGap('5.0.9', '5.1.0'), 'minor');
  assert.equal(versionGap('5.1.0', '5.1.10'), 'patch');
  // A collection ahead of the registry (a cached answer) is not « behind ».
  assert.equal(versionGap('6.0.0', '5.99.0'), 'current');
  assert.equal(versionGap('', ''), 'unknown');
});

test('asSyncFile rejects primitives, arrays and wrong section shapes', () => {
  assert.equal(asSyncFile(undefined), undefined);
  assert.equal(asSyncFile('{"schema":1}'), undefined);
  assert.equal(asSyncFile(42), undefined);
  assert.equal(asSyncFile([]), undefined);
  assert.equal(asSyncFile({ schema: '1' }), undefined);
  assert.equal(asSyncFile({ schema: 1, terraform: [] }), undefined);
  assert.equal(asSyncFile({ schema: 1, terraform: section({ resources: [] }) }), undefined);
  assert.equal(asSyncFile({ schema: 1, terraform: section({ history: {} }) }), undefined);
  assert.equal(
    asSyncFile({ schema: 1, terraform: section({ provider: { source: 42 } }) }),
    undefined
  );
});

test('asChangelogFile needs the files list and the resources map', () => {
  assert.equal(asChangelogFile(null), undefined);
  assert.equal(asChangelogFile('x'), undefined);
  assert.equal(asChangelogFile({ files: [] }), undefined);
  assert.equal(asChangelogFile({ files: [], resources: [] }), undefined);
  const empty = { source: 's', ref: 'r', files: [], resources: {} };
  assert.equal(asChangelogFile(empty), empty);
});

test('resourceCompatibility keeps five changes by default', () => {
  const many = {
    ...changelog,
    resources: {
      azurerm_storage_account: {
        since: '0.1.0',
        firstSeen: '0.1.0',
        total: 8,
        changes: Array.from({ length: 8 }, (_, index) => ({
          version: `5.${8 - index}.0`,
          date: null,
          kind: 'bugfix',
          text: `fix ${index}`,
        })),
      },
    },
  };
  const info = resourceCompatibility(sync, many, 'storage-account');
  assert.equal(info.changes.length, 5);
  assert.equal(info.changes[0].version, '5.8.0');
  assert.equal(info.totalChanges, 8);
  assert.equal(resourceCompatibility(sync, many, 'storage-account', 0).changes.length, 0);
});

test('resourceCompatibility falls back to the CHANGELOG files recorded in sync.json', () => {
  const info = resourceCompatibility(
    sync,
    { ...changelog, files: [] },
    'storage-account'
  );
  assert.equal(info.changelogUrl, 'https://example.test/v5.16.0/CHANGELOG.md');
  const noLink = resourceCompatibility(
    { schema: 1, terraform: section({ changelog: null }) },
    undefined,
    'storage-account'
  );
  assert.equal(noLink.changelogUrl, undefined);
});

test('resourceCompatibility claims no release for a run read on the default branch', () => {
  const info = resourceCompatibility(
    { schema: 1, terraform: section({ version: undefined }) },
    undefined,
    'storage-account'
  );
  assert.equal(info.checkedIn, undefined);
  assert.equal(info.checkedAt, undefined);
  // The pinned release is still known: the page was read at that tag.
  const pinned = resourceCompatibility(
    { schema: 1, terraform: section({ version: undefined }) },
    undefined,
    'data-lake-store'
  );
  assert.equal(pinned.checkedIn, '2.99.0');
  assert.equal(pinned.checkedAt, '2026-12-01T00:00:00Z');
});

test('resourceCompatibility of a snippet that never collected successfully', () => {
  const info = resourceCompatibility(
    {
      schema: 1,
      terraform: section({
        resources: { fresh: { type: 'azurerm_fresh', error: 'not-found' } },
      }),
    },
    undefined,
    'fresh'
  );
  assert.equal(info.error, 'not-found');
  assert.equal(info.checkedIn, undefined);
  assert.equal(info.checkedAt, undefined);
  assert.equal(info.totalChanges, 0);
  assert.equal(info.since, undefined);
  assert.equal(info.firstSeen, undefined);
});

test('resourceCompatibility of a file without a terraform section', () => {
  assert.equal(resourceCompatibility({ schema: 1 }, changelog, 'storage-account'), undefined);
});

test('codeSpans splits the code spans of a CHANGELOG line', () => {
  assert.deepEqual(codeSpans('`azurerm_a` - add `foo`'), [
    { text: 'azurerm_a', code: true },
    { text: ' - add ', code: false },
    { text: 'foo', code: true },
  ]);
  assert.deepEqual(codeSpans('plain text'), [{ text: 'plain text', code: false }]);
  assert.deepEqual(codeSpans(''), []);
  // An unmatched backtick is kept as text, never opens a code span.
  assert.deepEqual(codeSpans('a `b` c `d'), [
    { text: 'a ', code: false },
    { text: 'b', code: true },
    { text: ' c ', code: false },
    { text: '`d', code: false },
  ]);
  assert.deepEqual(codeSpans('ends with `'), [{ text: 'ends with ', code: false }, { text: '`', code: false }]);
});

test('the audit messages name the release, the replacement and the reason', () => {
  const realId = providerDatasets.azure.columns[0].items[0].id;
  const terraform = section({
    resources: {
      [realId]: { type: 'azurerm_x', error: 'no-example', deprecated: { text: 'gone' } },
    },
  });
  const findings = auditProviders({
    readSync: (provider) => (provider === 'azure' ? { schema: 1, terraform } : undefined),
    latestReleases: { 'hashicorp/azurerm': '6.1.0' },
  }).findings.filter((finding) => finding.provider === 'azure');
  const byRule = (rule) => findings.find((finding) => finding.rule === rule);

  assert.match(byRule('provider-version-outdated').message, /5\.16\.0.*6\.1\.0.*major/);
  assert.equal(byRule('provider-version-outdated').resourceId, undefined);
  assert.doesNotMatch(byRule('deprecated-resource').message, /Replacement/);
  assert.match(byRule('snippet-not-collected').message, /no-example/);
  // None of the sync rules is an error: CI must not break on a vendor release.
  assert.ok(
    findings
      .filter((finding) =>
        ['provider-version-outdated', 'deprecated-resource', 'snippet-not-collected'].includes(
          finding.rule
        )
      )
      .every((finding) => finding.severity !== 'error')
  );
});

test('the version rule compares with the release of the provider sync.json names', () => {
  const terraform = section({
    provider: { ...section().provider, source: 'azure/azapi' },
    version: '2.0.0',
  });
  const outdated = auditProviders({
    readSync: (provider) => (provider === 'azure' ? { schema: 1, terraform } : undefined),
    latestReleases: { 'hashicorp/azurerm': '9.0.0', 'azure/azapi': '2.1.0' },
  }).findings.filter((finding) => finding.rule === 'provider-version-outdated');
  assert.deepEqual(
    outdated.map((finding) => finding.severity),
    ['info']
  );
  assert.match(outdated[0].message, /azure\/azapi/);
});
