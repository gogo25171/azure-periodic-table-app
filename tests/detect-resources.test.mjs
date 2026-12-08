/* tests/detect-resources.test.mjs
 *
 * The diff behind `yarn detect:resources`, fed with registry fixtures (no
 * network): what counts as covered, what is new, what is a sub-resource, and
 * the payload handed to `yarn add:resource --file`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadTsModule, loadDataAudit } from '../scripts/lib/load-ts.mjs';
import {
  parseTerraformUrl,
  firstResourceType,
  collectKnownSlugs,
  registryResources,
  findParent,
  categoryFromKeywords,
  suggestCategory,
  humanizeSlug,
  selectBaselineVersion,
  detectProvider,
  selectPayloads,
  issueTitle,
  renderIssue,
  ISSUE_MARKER,
  PROVIDERS,
  CATEGORY_RULES,
} from '../scripts/lib/detect-resources.mjs';

const doc = (slug, subcategory = '', category = 'resources') => ({
  slug,
  subcategory,
  category,
  path: `website/docs/r/${slug}.html.markdown`,
});

test('parseTerraformUrl reads registry resource and data source URLs only', () => {
  assert.deepEqual(
    parseTerraformUrl('https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket'),
    { namespace: 'hashicorp/aws', kind: 'resources', slug: 's3_bucket' }
  );
  assert.equal(
    parseTerraformUrl('https://registry.terraform.io/providers/ovh/ovh/2.1.0/docs/data-sources/me').kind,
    'data-sources'
  );
  assert.equal(parseTerraformUrl('https://learn.microsoft.com/en-us/azure/templates/microsoft.app/jobs'), null);
  assert.equal(parseTerraformUrl(''), null);
  assert.equal(parseTerraformUrl(undefined), null);
});

test('firstResourceType returns the type of the first resource block', () => {
  const code = 'provider "azurerm" {}\nresource "azurerm_resource_group" "rg" {}\nresource "azurerm_vnet" "v" {}';
  assert.equal(firstResourceType(code), 'azurerm_resource_group');
  assert.equal(firstResourceType('data "aws_ami" "x" {}'), null);
  assert.equal(firstResourceType(null), null);
});

test('collectKnownSlugs prefers terraformUrl and falls back to the snippet', () => {
  const items = [
    { id: 'a', terraformUrl: 'https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/key_vault' },
    { id: 'b', terraformUrl: 'https://learn.microsoft.com/x', terraformCode: 'resource "azurerm_linux_web_app" "x" {}' },
    { id: 'c', terraformUrl: 'https://learn.microsoft.com/y' },
    { id: 'd', terraformUrl: 'https://learn.microsoft.com/z', terraformCode: 'resource "azapi_resource" "x" {}' },
    // Another vendor's URL is not a match, even with a matching slug.
    { id: 'e', terraformUrl: 'https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/key_vault' },
  ];
  const files = { c: 'resource "azurerm_container_app_job" "j" {}' };
  const known = collectKnownSlugs('azure', items, (id) => files[id] ?? null);
  assert.deepEqual([...known], [
    ['key_vault', 'a'],
    ['linux_web_app', 'b'],
    ['container_app_job', 'c'],
  ]);
});

test('collectKnownSlugs accepts the google-beta namespace for Google Cloud', () => {
  const items = [
    { id: 'gcp-x', terraformUrl: 'https://registry.terraform.io/providers/hashicorp/google-beta/latest/docs/resources/foo' },
  ];
  assert.deepEqual([...collectKnownSlugs('google', items)], [['foo', 'gcp-x']]);
});

test('registryResources keeps resource pages only, once each, sorted', () => {
  const resources = registryResources([
    doc('b_thing', 'B'),
    doc('a_thing', 'A'),
    doc('a_thing', 'A'),
    doc('a_source', 'A', 'data-sources'),
    doc('intro', '', 'guides'),
  ]);
  assert.deepEqual(resources.map((r) => r.slug), ['a_thing', 'b_thing']);
});

test('findParent returns the longest resource the slug extends', () => {
  const slugs = ['s3_bucket', 's3_bucket_policy', 's3', 'lb'];
  assert.equal(findParent('s3_bucket_policy', slugs), 's3_bucket');
  assert.equal(findParent('s3_bucket', slugs), 's3');
  assert.equal(findParent('lbx', slugs), null);
  assert.equal(findParent('lb', slugs), null);
});

test('categoryFromKeywords applies the specific families before the broad ones', () => {
  assert.equal(categoryFromKeywords('Database Migration'), 'MIGRATION');
  assert.equal(categoryFromKeywords('Network Security'), 'SECURITY');
  assert.equal(categoryFromKeywords('Managed Kubernetes Service (MKS)'), 'CONTAINERS');
  assert.equal(categoryFromKeywords('Cloud (Stackdriver) Logging'), 'MANAGEMENT');
  assert.equal(categoryFromKeywords('API Gateway'), 'INTEGRATION');
  assert.equal(categoryFromKeywords('Public IPs'), 'NETWORKING');
  assert.equal(categoryFromKeywords('Vertex AI'), 'AIANDML');
  assert.equal(categoryFromKeywords('Base'), 'GENERAL');
  assert.equal(categoryFromKeywords(''), null);
  assert.equal(categoryFromKeywords('Continuum'), null);
});

test('suggestCategory trusts the dataset when two resources agree', () => {
  const votes = { 'Object Storage': { MANAGEMENT: 1 }, Compute: { CONTAINERS: 2, COMPUTEANDWEB: 1 } };
  assert.deepEqual(suggestCategory('Compute', 'x', votes), { key: 'CONTAINERS', source: 'dataset' });
  // A single vote loses against a keyword match on the subcategory...
  assert.deepEqual(suggestCategory('Object Storage', 'x', votes), { key: 'STORAGE', source: 'subcategory' });
  // ...but wins over the slug keywords and the fallback.
  assert.deepEqual(suggestCategory('Continuum', 'x', { Continuum: { DEVTOOLS: 1 } }), {
    key: 'DEVTOOLS',
    source: 'dataset',
  });
  assert.deepEqual(suggestCategory('Continuum', 'event_queue'), { key: 'INTEGRATION', source: 'slug' });
  assert.deepEqual(suggestCategory('Continuum', 'collector'), { key: 'MANAGEMENT', source: 'fallback' });
});

test('humanizeSlug capitalises words and known acronyms', () => {
  assert.equal(humanizeSlug('s3_bucket'), 'S3 Bucket');
  assert.equal(humanizeSlug('kubernetes_cluster'), 'Kubernetes Cluster');
  assert.equal(humanizeSlug('vpc_ipam_pool'), 'VPC Ipam Pool');
});

test('selectBaselineVersion picks the newest stable release before the cutoff', () => {
  const versions = [
    { version: '1.0.0', publishedAt: '2026-11-01T00:00:00Z' },
    { version: '1.1.0', publishedAt: '2026-11-20T00:00:00Z' },
    { version: '1.2.0-beta', publishedAt: '2026-11-25T00:00:00Z' },
    { version: '1.2.0', publishedAt: '2026-12-05T00:00:00Z' },
  ];
  assert.equal(selectBaselineVersion(versions, '2026-11-30T00:00:00Z', '1.2.0').version, '1.1.0');
  // The latest release is never its own baseline.
  assert.equal(selectBaselineVersion(versions, '2026-12-31T00:00:00Z', '1.2.0').version, '1.1.0');
  assert.equal(selectBaselineVersion(versions, '2026-10-01T00:00:00Z', '1.2.0'), null);
});

function fixture() {
  const items = [
    {
      id: 'aws-s3',
      category: 'Storage',
      terraformUrl: 'https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket',
    },
    {
      id: 'aws-old',
      category: 'Compute & Web',
      terraformUrl: 'https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/removed_thing',
    },
  ];
  const latest = {
    version: '6.1.0',
    source: 'https://github.com/hashicorp/terraform-provider-aws',
    docs: [
      doc('s3_bucket', 'S3 (Simple Storage)'),
      doc('s3_bucket_policy', 'S3 (Simple Storage)'),
      doc('s3_vectors_index', 'S3 Vectors'),
      doc('sqs_queue', 'SQS (Simple Queue)'),
      doc('ami', 'EC2', 'data-sources'),
    ],
  };
  const baseline = {
    version: '6.0.0',
    publishedAt: '2026-11-20T00:00:00Z',
    docs: latest.docs.filter((d) => d.slug !== 's3_vectors_index'),
  };
  const labels = { Storage: 'STORAGE', 'Compute & Web': 'COMPUTEANDWEB' };
  return detectProvider({
    provider: 'aws',
    items,
    latest,
    baseline,
    existingIds: new Set(['aws-s3', 'aws-old', 'aws-sqs-queue']),
    categoryKeyOf: (label) => labels[label] ?? null,
  });
}

test('detectProvider separates missing, top-level, new and stale resources', () => {
  const result = fixture();
  assert.equal(result.registryResources, 4);
  assert.equal(result.covered, 1);
  assert.deepEqual(result.counts, { missing: 3, topLevel: 2, fresh: 1, stale: 1 });
  assert.deepEqual(result.stale, [{ id: 'aws-old', terraformType: 'aws_removed_thing' }]);
  assert.deepEqual(
    selectPayloads(result, 'new').map((p) => p.id),
    ['aws-s3-vectors-index']
  );
  assert.deepEqual(
    selectPayloads(result, 'top-level').map((p) => p.id),
    ['aws-s3-vectors-index', 'aws-sqs-queue']
  );
  assert.equal(selectPayloads(result, 'all').length, 3);
});

test('detectProvider payloads are ready for yarn add:resource --file', () => {
  const [policy] = fixture().payloads;
  assert.equal(policy.provider, 'aws');
  assert.equal(policy.id, 'aws-s3-bucket-policy');
  assert.equal(policy.name, 'S3 Bucket Policy');
  assert.equal(
    policy.terraformUrl,
    'https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket_policy'
  );
  assert.equal(policy.resource, 'aws_s3_bucket_policy');
  assert.equal(policy.slug, '');
  assert.equal(policy.restrictions, '');
  assert.equal(policy.icon, '');
  assert.equal(policy.terraformCode, '');
  assert.equal('column' in policy, false);
  assert.equal(policy._detection.parent, 'aws_s3_bucket');
  assert.equal(
    policy._detection.docSource,
    'https://github.com/hashicorp/terraform-provider-aws/blob/HEAD/website/docs/r/s3_bucket_policy.html.markdown'
  );
});

test('detectProvider learns categories from the dataset and flags id conflicts', () => {
  const byId = Object.fromEntries(fixture().payloads.map((p) => [p.id, p]));
  // One vote (aws-s3 in "S3 (Simple Storage)") and the keywords agree.
  assert.equal(byId['aws-s3-bucket-policy'].category, 'STORAGE');
  assert.equal(byId['aws-sqs-queue'].category, 'INTEGRATION');
  assert.equal(byId['aws-sqs-queue']._detection.idConflict, true);
  assert.equal(byId['aws-s3-vectors-index']._detection.idConflict, false);
});

test('Azure payloads keep `resource` for the ARM namespace and use bare ids', () => {
  const result = detectProvider({
    provider: 'azure',
    items: [],
    latest: { version: '5.0.0', docs: [doc('key_vault', 'Key Vault')] },
  });
  const [payload] = result.payloads;
  assert.equal(payload.id, 'key-vault');
  assert.equal(payload.resource, '');
  assert.equal(payload.category, 'SECURITY');
  // Without a baseline nothing is reported as new.
  assert.equal(result.counts.fresh, 0);
});

test('renderIssue carries the marker, the counts and stays under the size limit', () => {
  const result = fixture();
  assert.equal(issueTitle(result), 'AWS: 1 new Terraform resource detected');
  const body = renderIssue(result);
  assert.ok(body.startsWith(ISSUE_MARKER('aws')));
  assert.match(body, /aws_s3_vectors_index/);
  assert.match(body, /`aws-old` \(`aws_removed_thing`\)/);
  // GitHub only renders the markdown list inside <details> after a blank line.
  assert.match(body, /<\/summary>\n\n- \*\*/);

  const many = {
    ...result,
    payloads: Array.from({ length: 5000 }, (_, i) => ({
      ...result.payloads[2],
      _detection: { ...result.payloads[2]._detection, terraformType: `aws_resource_number_${i}` },
    })),
  };
  const long = renderIssue(many, { maxLength: 8000 });
  assert.ok(long.length <= 8000, `body is ${long.length} characters`);
  assert.match(long, /Truncated/);
});

test('PROVIDERS matches the datasets, their id prefixes and the category enum', () => {
  const { providerDatasets } = loadDataAudit();
  const { Categories } = loadTsModule(path.join(ROOT, 'src', 'app', 'constants.ts'));

  assert.deepEqual(Object.keys(PROVIDERS).sort(), Object.keys(providerDatasets).sort());
  for (const [provider, config] of Object.entries(PROVIDERS)) {
    for (const column of providerDatasets[provider].columns) {
      for (const item of column.items) {
        assert.ok(item.id.startsWith(config.idPrefix), `${item.id} lacks ${config.idPrefix}`);
      }
    }
  }
  for (const [key] of CATEGORY_RULES) assert.ok(key in Categories, `unknown category ${key}`);

  // `yarn add:provider` inserts the new provider right after this anchor.
  const source = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'detect-resources.mjs'), 'utf8');
  assert.ok(source.includes('export const PROVIDERS = {'));
});
