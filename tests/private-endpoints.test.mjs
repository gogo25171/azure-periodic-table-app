/* tests/private-endpoints.test.mjs
 *
 * Private endpoint DNS records resolved from the Microsoft snapshot, the
 * parent targets, the guidance notes and the `dnsConfiguration` fallback.
 * The first cases come from the upstream catalog's tests.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const { getPrivateEndpoints, RELATED_TARGETS, GUIDANCE } = loadTsModule(
  path.join(ROOT, 'src', 'lib', 'private-endpoints.ts')
);
const { columns } = loadTsModule(path.join(ROOT, 'src', 'app', 'data', 'azure.ts'));
const { auditProviders } = loadTsModule(path.join(ROOT, 'src', 'lib', 'data-audit.ts'));
const items = columns.flatMap((column) => column.items);
const snapshot = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src', 'app', 'data', 'private-endpoint-dns.json'), 'utf8')
);

test('storage DNS records stay paired with their group and cloud', () => {
  const blob = getPrivateEndpoints({
    id: 'blob-container',
    resource: 'Microsoft.Storage',
    entity: 'storageAccounts/blobServices/containers',
  });
  assert.equal(blob.related, true);
  assert.equal(blob.source, 'microsoft');
  assert.equal(blob.target, 'Microsoft.Storage/storageAccounts');
  assert.deepEqual(blob.clouds.commercial[0].groups, ['blob', 'blob_secondary']);
  assert.deepEqual(blob.clouds.commercial[0].zones, ['privatelink.blob.core.windows.net']);
  assert.deepEqual(blob.clouds.china[0].zones, ['privatelink.blob.core.chinacloudapi.cn']);
  assert.equal(blob.clouds.government.length, 1);
});

test('static apps, Arc clusters and sandbox ingress resolve to their own targets', () => {
  const app = getPrivateEndpoints({ id: 'static-web-app', resource: 'Microsoft.Web', entity: 'staticSites' });
  assert.equal(app.related, false);
  assert.deepEqual(app.clouds.commercial[0].groups, ['staticSites']);
  const arc = getPrivateEndpoints({
    id: 'arc-enabled-kubernetes-cluster',
    resource: 'Microsoft.Kubernetes',
    entity: 'connectedClusters',
  });
  assert.equal(arc.target, 'Microsoft.HybridCompute/privateLinkScopes');
  const sandbox = getPrivateEndpoints({
    id: 'azure-container-apps-sandboxes',
    resource: 'Microsoft.App',
    entity: 'sandboxGroups',
  });
  assert.deepEqual(sandbox.clouds.commercial[0].groups, ['managedEnvironments']);
});

test('retired services and service-specific guidance do not inherit generic DNS records', () => {
  assert.equal(
    getPrivateEndpoints({
      id: 'personalizer-service',
      resource: 'Microsoft.CognitiveServices',
      entity: 'accounts',
      lifecycle: 'Retired October 1, 2026.',
    }),
    undefined
  );
  const backup = getPrivateEndpoints({ id: 'backup-vault', resource: 'Microsoft.DataProtection', entity: 'backupVaults' });
  assert.deepEqual(backup.clouds, {});
  assert.match(backup.note.text, /do not currently support/);
});

test('Managed Redis uses its product DNS suffix on the shared Redis Enterprise ARM type', () => {
  const redis = getPrivateEndpoints({
    id: 'azure-managed-redis',
    name: 'Azure Managed Redis',
    resource: 'Microsoft.Cache',
    entity: 'redisEnterprise',
  });
  assert.deepEqual(redis.clouds.commercial.map((row) => row.zones), [['privatelink.redis.azure.net']]);
});

test('an App Service Environment points to the records of its apps', () => {
  const ase = getPrivateEndpoints({ id: 'app-service-environment', resource: 'Microsoft.Web', entity: 'hostingEnvironments' });
  assert.equal(ase.related, true);
  assert.equal(ase.target, 'Microsoft.Web/sites');
  assert.deepEqual(ase.clouds.commercial[0].groups, ['sites']);
  assert.match(ase.note.text, /individual App Service app/);
});

test('dnsConfiguration is the fallback for a type the Microsoft page does not list', () => {
  const dnsConfiguration = {
    commercial: {
      subresourceNames: ['widget'],
      privateDnsZoneNames: ['privatelink.widget.example.net'],
      publicDnsForwarderNames: ['widget.example.net'],
    },
    china: { subresourceNames: [], privateDnsZoneNames: [], publicDnsForwarderNames: [] },
  };
  const info = getPrivateEndpoints({ id: 'widget', resource: 'Microsoft.Example', entity: 'widgets', dnsConfiguration });
  assert.equal(info.source, 'catalog');
  assert.equal(info.target, 'Microsoft.Example/widgets');
  assert.deepEqual(info.clouds, {
    commercial: [
      { groups: ['widget'], zones: ['privatelink.widget.example.net'], forwarders: ['widget.example.net'] },
    ],
  });
  // The snapshot wins when it covers the type.
  const storage = getPrivateEndpoints({ id: 'storage-account', resource: 'Microsoft.Storage', entity: 'storageAccounts', dnsConfiguration });
  assert.equal(storage.source, 'microsoft');
  assert.ok(storage.clouds.commercial.some((row) => row.groups.includes('blob')));
});

test('a resource with no record, no fallback and no note gets nothing', () => {
  assert.equal(getPrivateEndpoints({ id: 'resource-group', resource: 'Microsoft.Resources', entity: 'resourceGroups' }), undefined);
  assert.equal(getPrivateEndpoints({ id: 'no-type' }), undefined);
});

test('the snapshot has the shape the resolver expects', () => {
  const clouds = new Set(['Commercial', 'Government', 'China']);
  for (const [type, entry] of Object.entries(snapshot)) {
    assert.equal(type, type.toLowerCase(), `${type} must be lowercase`);
    assert.match(type, /^microsoft\.[a-z0-9.]+\/[a-z0-9/]+$/i, `${type} is not an ARM type`);
    for (const [cloud, rows] of Object.entries(entry)) {
      assert.ok(clouds.has(cloud), `${type}: unknown cloud ${cloud}`);
      for (const row of rows) {
        assert.ok(row.groups.length > 0, `${type} ${cloud}: a row without group`);
        assert.ok(Array.isArray(row.zones) && Array.isArray(row.forwarders), `${type} ${cloud}: malformed row`);
      }
    }
  }
});

test('every mapped id is an Azure resource, and the dataset resolves cleanly', () => {
  const ids = new Set(items.map((item) => item.id));
  for (const id of [...Object.keys(RELATED_TARGETS), ...Object.keys(GUIDANCE)]) {
    assert.ok(ids.has(id), `${id} is mapped in private-endpoints.ts but is not an Azure id`);
  }
  const resolved = items.map(getPrivateEndpoints).filter(Boolean);
  assert.ok(resolved.length >= 100, `only ${resolved.length} Azure resources have private endpoint data`);
  for (const info of resolved) {
    assert.ok(Object.keys(info.clouds).length > 0 || info.note, 'empty private endpoint info');
  }
});

test('the audit finds no superseded dnsConfiguration and no stale mapping', () => {
  const report = auditProviders();
  const rules = new Set(report.findings.map((finding) => finding.rule));
  assert.ok(!rules.has('superseded-dns-configuration'), 'azure.ts still carries a superseded dnsConfiguration');
  assert.ok(!rules.has('stale-private-endpoint-mapping'));
});

test('legacy HDInsight cluster types get no card, like retired services', () => {
  const storm = items.find((item) => item.id === 'hdinsight-storm-cluster');
  assert.match(storm.lifecycle, /^Legacy cluster type/);
  assert.equal(getPrivateEndpoints(storm), undefined);
  const spark = items.find((item) => item.id === 'hdinsight-spark-cluster');
  assert.deepEqual(getPrivateEndpoints(spark).clouds.commercial[0].groups, ['gateway', 'headnode']);
});

// The resources that carried a hand-written dnsConfiguration before the
// snapshot replaced it (2026-12-08). A refresh of the snapshot or a renamed
// ARM type must not silently take their records away.
const FORMER_DNS_CONFIGURATION = [
  'app-service-environment',
  'app-service',
  'arc-enabled-kubernetes-cluster',
  'static-web-app',
  'batch-account',
  'container-kubernetes-service',
  'container-registry',
  'cosmos-db-account',
  'cache-for-redis',
  'sql-server',
  'sql-managed-instance',
  'postgresql-flexible-server',
  'mysql-flexible-server',
  'azure-managed-redis',
  'storage-account',
  'azure-file-sync',
  'search-service',
  'openai-service',
  'speech-service',
  'language-service',
  'translator-service',
  'vision-service',
  'face-service',
  'content-safety-service',
  'bot-service',
  'document-intelligence-service',
  'video-indexer-service',
  'immersive-reader-service',
  'microsoft-foundry-account',
  'databricks-workspace',
  'data-explorer-cluster',
  'data-factory',
  'event-hub-namespace',
  'event-grid',
  'hdinsight-hadoop-cluster',
  'hdinsight-hbase-cluster',
  'hdinsight-kafka-cluster',
  'hdinsight-spark-cluster',
  'iot-hub',
  'iot-device-provisioning-services',
  'synapse-analytics-workspace',
  'event-grid-namespace',
  'virtual-desktop-workspace',
  'app-configuration-store',
  'signalr',
  'azure-web-pubsub',
  'api-management',
  'service-bus-namespace',
  'recovery-services-vault',
  'azure-migrate-project',
  'key-vault',
  'key-vault-managed-hsm',
  'automation-account',
  'azure-monitor-workspace',
];

test('the resources of the former dnsConfiguration keep Microsoft records', () => {
  for (const id of FORMER_DNS_CONFIGURATION) {
    const item = items.find((candidate) => candidate.id === id);
    assert.ok(item, `${id} is no longer an Azure id`);
    const info = getPrivateEndpoints(item);
    assert.equal(info?.source, 'microsoft', `${id} lost its Microsoft private endpoint records`);
    assert.ok(info.clouds.commercial?.length, `${id} has no public cloud record`);
  }
});
