/* tests/admin-sync.test.mjs
 *
 * The freshness sections of the admin dashboard: the server-side reads of
 * sync.json / changelog.json (src/lib/provider-sync-files.ts) and the report
 * POST /api/admin/audit answers (src/lib/admin-sync.ts), fed with fixtures
 * instead of the disk, the registry and GitHub.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, loadTsModule, loadDataAudit } from '../scripts/lib/load-ts.mjs';

const { readSyncFile, readChangelogFile } = loadTsModule(
  path.join(ROOT, 'src', 'lib', 'provider-sync-files.ts')
);
const { buildAdminReport, latestReleases } = loadTsModule(
  path.join(ROOT, 'src', 'lib', 'admin-sync.ts')
);
const { providerDatasets, TERRAFORM_SOURCES } = loadDataAudit();

const azureIds = providerDatasets.azure.columns.flatMap((column) =>
  column.items.map((item) => item.id)
);

const azureSync = {
  schema: 1,
  terraform: {
    provider: {
      source: 'hashicorp/azurerm',
      namespace: 'hashicorp',
      name: 'azurerm',
      repository: 'https://github.com/hashicorp/terraform-provider-azurerm',
    },
    collectedAt: '2026-12-01T00:00:00Z',
    version: '5.10.0',
    summary: { resources: 2, failed: 1 },
    resources: {
      [azureIds[0]]: { type: 'azurerm_a', manual: true },
      [azureIds[1]]: { type: 'azurerm_b', error: 'not-found' },
    },
    history: [
      { collectedAt: '2026-12-01T00:00:00Z', added: [], modified: [], removed: [], failed: [azureIds[1]] },
    ],
  },
};

function temporaryRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-sync-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function writeCodeFile(root, provider, name, content) {
  const directory = path.join(root, 'public', provider, 'code');
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, name);
  fs.writeFileSync(file, content);
  return file;
}

test('readSyncFile and readChangelogFile read the files of a provider', (t) => {
  const root = temporaryRoot(t);
  writeCodeFile(root, 'azure', 'sync.json', JSON.stringify(azureSync));
  writeCodeFile(
    root,
    'azure',
    'changelog.json',
    JSON.stringify({ source: 'hashicorp/azurerm', ref: 'v5.10.0', files: ['f'], resources: {} })
  );
  assert.equal(readSyncFile('azure', root).terraform.version, '5.10.0');
  assert.equal(readChangelogFile('azure', root).ref, 'v5.10.0');
});

test('a provider without the files, or with broken ones, resolves to undefined', (t) => {
  const root = temporaryRoot(t);
  assert.equal(readSyncFile('ovh', root), undefined);
  assert.equal(readChangelogFile('ovh', root), undefined);

  writeCodeFile(root, 'aws', 'sync.json', '{ not json');
  writeCodeFile(root, 'aws', 'changelog.json', JSON.stringify({ resources: 'nope' }));
  assert.equal(readSyncFile('aws', root), undefined);
  assert.equal(readChangelogFile('aws', root), undefined);

  writeCodeFile(root, 'google', 'sync.json', JSON.stringify({ ...azureSync, schema: 99 }));
  assert.equal(readSyncFile('google', root), undefined);
});

test('readSyncFile follows the file when it changes on disk', (t) => {
  const root = temporaryRoot(t);
  const file = writeCodeFile(root, 'azure', 'sync.json', JSON.stringify(azureSync));
  assert.equal(readSyncFile('azure', root).terraform.version, '5.10.0');

  const next = structuredClone(azureSync);
  next.terraform.version = '5.11.0';
  fs.writeFileSync(file, JSON.stringify(next));
  // Make sure the modification time moves even on coarse file systems.
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(file, later, later);
  assert.equal(readSyncFile('azure', root).terraform.version, '5.11.0');
});

test('latestReleases asks for every default provider and the ones sync.json names', async () => {
  const asked = [];
  const releases = await latestReleases({
    readSync: (provider) =>
      provider === 'google'
        ? {
            schema: 1,
            terraform: {
              ...azureSync.terraform,
              provider: { ...azureSync.terraform.provider, source: 'hashicorp/google-beta' },
            },
          }
        : undefined,
    fetchRelease: async (source) => {
      asked.push(source);
      // The registry did not answer for ovh.
      return source === 'ovh/ovh' ? undefined : { version: '1.0.0', publishedAt: '' };
    },
  });
  assert.deepEqual(
    asked.sort(),
    [...new Set([...Object.values(TERRAFORM_SOURCES), 'hashicorp/google-beta'])].sort()
  );
  assert.equal(releases['ovh/ovh'], undefined);
  assert.equal(releases['hashicorp/google-beta'].version, '1.0.0');
});

test('buildAdminReport joins the audit, the sync overview and the scheduled tasks', async () => {
  const report = await buildAdminReport({
    iconExists: () => true,
    listSnippetFiles: (provider, language) =>
      provider === 'azure' && language === 'terraform'
        ? [`${azureIds[0]}.tf`, `${azureIds[1]}.tf`, 'renamed-long-ago.tf']
        : [],
    readSync: (provider) => (provider === 'azure' ? azureSync : undefined),
    fetchRelease: async (source) =>
      source === 'hashicorp/azurerm' ? { version: '6.0.0', publishedAt: '2026-12-05T00:00:00Z' } : undefined,
    schedules: async () => [{ file: 'x.yml', name: 'X', cron: '0 0 * * 0' }],
    github: { repository: 'o/r', tokenConfigured: false },
  });

  assert.deepEqual(report.github, { repository: 'o/r', tokenConfigured: false });
  assert.deepEqual(report.schedules.map((schedule) => schedule.file), ['x.yml']);
  assert.deepEqual(
    report.sync.map((overview) => overview.provider),
    Object.keys(providerDatasets)
  );

  const azure = report.sync.find((overview) => overview.provider === 'azure');
  assert.equal(azure.gap, 'major');
  assert.equal(azure.latestVersion, '6.0.0');
  assert.equal(azure.snippets, 2);
  assert.equal(azure.orphans, 1);
  assert.deepEqual(azure.manual, [azureIds[0]]);
  assert.deepEqual(azure.failed, [azureIds[1]]);
  assert.equal(azure.history.length, 1);

  // A provider without sync.json is listed with its default registry address.
  const ovh = report.sync.find((overview) => overview.provider === 'ovh');
  assert.equal(ovh.source, 'ovh/ovh');
  assert.equal(ovh.collectedVersion, undefined);
  assert.equal(ovh.gap, 'unknown');

  const rules = (rule) => report.findings.filter((finding) => finding.rule === rule);
  assert.deepEqual(
    rules('provider-version-outdated').map((finding) => [finding.provider, finding.severity]),
    [['azure', 'warning']]
  );
  assert.deepEqual(
    rules('snippet-not-collected').map((finding) => finding.resourceId),
    [azureIds[1]]
  );
  assert.ok(rules('orphan-snippet').some((finding) => finding.message.includes('renamed-long-ago.tf')));
});
