/* scripts/lib/detect-resources.mjs
 *
 * Pure logic behind `yarn detect:resources`: no network and no file access, so
 * the tests can feed it registry fixtures. The CLI in
 * scripts/detect-new-resources.mjs does the fetching and the writing.
 */

/** Terraform provider of each dataset, and how its resources are named. */
export const PROVIDERS = {
  azure: {
    label: 'Azure',
    namespace: 'hashicorp/azurerm',
    aliases: [],
    typePrefix: 'azurerm_',
    idPrefix: '',
    // `resource` holds the ARM namespace (Microsoft.Network) in azure.ts.
    resourceIsTerraformType: false,
  },
  aws: {
    label: 'AWS',
    namespace: 'hashicorp/aws',
    aliases: [],
    typePrefix: 'aws_',
    idPrefix: 'aws-',
    resourceIsTerraformType: true,
  },
  google: {
    label: 'Google Cloud',
    namespace: 'hashicorp/google',
    aliases: ['hashicorp/google-beta'],
    typePrefix: 'google_',
    idPrefix: 'gcp-',
    resourceIsTerraformType: true,
  },
  ovh: {
    label: 'OVHcloud',
    namespace: 'ovh/ovh',
    aliases: [],
    typePrefix: 'ovh_',
    idPrefix: 'ovh-',
    resourceIsTerraformType: true,
  },
  scaleway: {
    label: 'Scaleway',
    namespace: 'scaleway/scaleway',
    aliases: [],
    typePrefix: 'scaleway_',
    idPrefix: 'scaleway-',
    resourceIsTerraformType: true,
  },
};

export const SCOPES = ['new', 'top-level', 'all'];

const REGISTRY_URL =
  /registry\.terraform\.io\/providers\/([^/]+)\/([^/]+)\/[^/]+\/docs\/(resources|data-sources)\/([A-Za-z0-9_]+)/;

/** Splits a registry documentation URL, or returns null for any other URL. */
export function parseTerraformUrl(url) {
  const match = REGISTRY_URL.exec(url ?? '');
  if (!match) return null;
  const [, owner, name, kind, slug] = match;
  return { namespace: `${owner}/${name}`.toLowerCase(), kind, slug: slug.toLowerCase() };
}

/** Type of the first `resource "<type>" "<name>"` block of a snippet. */
export function firstResourceType(code) {
  const match = /resource\s+"([a-z0-9_]+)"\s+"/.exec(code ?? '');
  return match ? match[1] : null;
}

/** Iterates over every item of a `columns` array. */
export function flattenItems(columns) {
  return (columns ?? []).flatMap((column) => column.items ?? []);
}

/**
 * Registry slugs the dataset already covers, mapped to the dataset id. The
 * `terraformUrl` decides; an item linking elsewhere (Azure items pointing at
 * the azapi templates on Microsoft Learn) falls back to the first resource of
 * its snippet, read through `readSnippet(id)` then the inline `terraformCode`.
 */
export function collectKnownSlugs(provider, items, readSnippet = () => null) {
  const config = PROVIDERS[provider];
  const namespaces = [config.namespace, ...config.aliases];
  const known = new Map();

  for (const item of items) {
    const parsed = parseTerraformUrl(item.terraformUrl);
    if (parsed && namespaces.includes(parsed.namespace)) {
      if (parsed.kind === 'resources' && !known.has(parsed.slug)) {
        known.set(parsed.slug, item.id);
      }
      continue;
    }
    const type =
      firstResourceType(readSnippet(item.id)) ?? firstResourceType(item.terraformCode);
    if (type && type.startsWith(config.typePrefix)) {
      const slug = type.slice(config.typePrefix.length);
      if (!known.has(slug)) known.set(slug, item.id);
    }
  }
  return known;
}

/** The `resources` pages of a registry `docs` array, one entry per slug. */
export function registryResources(docs) {
  const bySlug = new Map();
  for (const doc of docs ?? []) {
    if (doc.category !== 'resources' || !doc.slug) continue;
    const slug = doc.slug.toLowerCase();
    if (!bySlug.has(slug)) {
      bySlug.set(slug, {
        slug,
        subcategory: (doc.subcategory ?? '').trim(),
        path: doc.path ?? '',
      });
    }
  }
  return [...bySlug.values()].sort((a, b) => a.slug.localeCompare(b.slug));
}

/**
 * The longest other slug this one extends (`s3_bucket` for
 * `s3_bucket_policy`): a resource with a parent is usually a sub-resource
 * (policy, attachment, association) rather than a service of its own.
 */
export function findParent(slug, slugs) {
  let parent = null;
  for (const candidate of slugs) {
    if (
      candidate !== slug &&
      slug.startsWith(`${candidate}_`) &&
      (!parent || candidate.length > parent.length)
    ) {
      parent = candidate;
    }
  }
  return parent;
}

/**
 * Keyword rules from a registry subcategory (or slug) to a `Categories` key,
 * tried in order: the specific families come before the broad ones
 * ("Database Migration" is Migration, "Network Security" is Security).
 */
export const CATEGORY_RULES = [
  ['VIRTUALDESKTOP', /desktop|workspaces|appstream|workstations/],
  ['MANAGEMENT', /monitor|logging|log analytics|logs? (data|subscription)|observability|application insights|cloudwatch|cloudtrail|cockpit|x-ray/],
  ['MIGRATION', /migrat|\bdms\b|datasync|snow|storage mover|transfer|site recovery|data ?box/],
  ['AIANDML', /machine learning|\bai\b|\bml\b|sagemaker|bedrock|cognitive|openai|vertex|gemini|inference|dialogflow|comprehend|rekognition|\blex\b|polly|textract|kendra|translate|transcribe|speech|vision|\bbot\b|video indexer|discovery engine|vector search|model armor|tpu/],
  ['CONTAINERS', /kubernetes|container|\beks\b|\becs\b|\baks\b|\becr\b|gke|openshift|rancher|registry|service fabric|app runner/],
  ['DATABASES', /database|\bsql\b|rds|dynamo|cosmos|redis|mongo|memcache|memorystore|elasticache|spanner|bigtable|firestore|datastore|postgres|mysql|maria|neptune|documentdb|keyspaces|alloydb|timestream|qldb|horizondb/],
  ['ANALYTICSANDIOT', /analytics|\biot\b|kinesis|glue|athena|\bemr\b|redshift|data factory|synapse|databricks|bigquery|biglake|dataflow|dataproc|dataform|dataplex|datastream|data catalog|data lineage|data fusion|data explorer|data share|data orchestrator|hdinsight|kafka|\bmsk\b|opensearch|elasticsearch|quicksight|lake formation|purview|composer|airflow|looker|fabric|power ?bi|digital twins|stream/],
  ['INTEGRATION', /integration|messag|queue|\bsqs\b|\bsns\b|eventbridge|event ?grid|event ?hub|eventarc|service ?bus|pub\/?sub|api management|api gateway|apigee|\bapi\b|logic app|step functions|workflows?|\bmq\b|appsync|e-?mail|\bses\b|notification|scheduler|tasks|communication|relay/],
  ['DEVTOOLS', /devops|code ?(build|commit|pipeline|deploy|artifact|catalyst|star)|cloud build|source (repositories|manager)|cloud deploy|dev ?center|dev ?test|developer|load test|app configuration|cloud9|amplify|chaos|firebase/],
  ['SECURITY', /security|\biam\b|identity|access|\bkms\b|key (vault|manage)|secret|\bwaf\b|firewall|guardduty|shield|certificate|\bacm\b|cognito|macie|inspector|sentinel|defender|\baad\b|active directory|privileged|binary authorization|data loss|\bdlp\b|confidential|attestation|hardware security|\bhsm\b|recaptcha|beyondcorp|signing|authorization|policy|chronicle|intrusion/],
  ['STORAGE', /storage|\bs3\b|block|file|backup|glacier|\befs\b|\bfsx\b|disk|bucket|archive|netapp|lustre|nas|object|parallelstore|dataprotection|recovery services/],
  ['NETWORKING', /network|\bvpc\b|dns|route ?53|load ?balanc|\blb\b|cdn|cloudfront|front ?door|gateway|vpn|peering|\bips?\b|ipam|interlink|vrack|traffic|direct connect|express ?route|private (link|endpoint)|subnet|\bnat\b|edge|domain|connect|nginx/],
  ['COMPUTEANDWEB', /compute|\bec2\b|virtual machine|instances?|lambda|functions?|app service|web|batch|lightsail|beanstalk|app engine|cloud run|metal|apple silicon|auto ?scaling|hosting|spring|vmware|dedicated|\bvps\b|\bhpc\b|outposts|jobs|server|hybrid compute|arc\b/],
  ['GENERAL', /^base$|management group|subscription|resource group/],
  ['MANAGEMENT', /management|account|billing|cost|budget|consumption|savings|advisor|automation|systems manager|\bssm\b|tags?|cloudformation|service catalog|control tower|organization|resource manager|maintenance|blueprint|lighthouse|annotations|project|support|health|quota|config|portal|dashboard|template|asset|essential contacts/],
];

/** Suggests a category key from the keyword rules, or null. */
export function categoryFromKeywords(text) {
  const value = (text ?? '').toLowerCase();
  if (!value) return null;
  for (const [key, pattern] of CATEGORY_RULES) {
    if (pattern.test(value)) return key;
  }
  return null;
}

/**
 * Category keys the dataset already uses per registry subcategory, from the
 * resources it covers: `{ subcategory: { KEY: count } }`. It encodes the
 * owner's own choices, so it outranks the keyword rules.
 */
export function buildCategoryVotes(known, resources, items, categoryKeyOf) {
  const subcategoryOf = new Map(resources.map((r) => [r.slug, r.subcategory]));
  const itemById = new Map(items.map((item) => [item.id, item]));
  const votes = {};
  for (const [slug, id] of known) {
    const subcategory = subcategoryOf.get(slug);
    const key = categoryKeyOf(itemById.get(id)?.category);
    if (!subcategory || !key) continue;
    votes[subcategory] ??= {};
    votes[subcategory][key] = (votes[subcategory][key] ?? 0) + 1;
  }
  return votes;
}

/**
 * Picks a category: the dataset's choice for the same subcategory when at
 * least two resources agree, then keywords on the subcategory, then a single
 * dataset vote, then keywords on the slug.
 */
export function suggestCategory(subcategory, slug, votes = {}) {
  const tally = votes[subcategory];
  const [voted, count] = tally
    ? Object.entries(tally).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]
    : [null, 0];
  if (count >= 2) return { key: voted, source: 'dataset' };
  const fromSubcategory = categoryFromKeywords(subcategory);
  if (fromSubcategory) return { key: fromSubcategory, source: 'subcategory' };
  if (voted) return { key: voted, source: 'dataset' };
  const fromSlug = categoryFromKeywords(slug.replace(/_/g, ' '));
  if (fromSlug) return { key: fromSlug, source: 'slug' };
  return { key: 'MANAGEMENT', source: 'fallback' };
}

const ACRONYMS = new Set(
  'acm ai api apis arm cdn cicd cpu db dms dns ec2 ecr ecs efs eks emr fsx gke gpu hsm http https iam iot ip ips ipv4 ipv6 kms lb ml mq msk nat nfs os ram rds s3 saml ses sms sns sql sqs ssh ssl ssm tcp tls tpu udp url vm vms vpc vpn waf'.split(
    ' '
  )
);

/** "s3_bucket" -> "S3 Bucket", "kubernetes_cluster" -> "Kubernetes Cluster". */
export function humanizeSlug(slug) {
  return slug
    .split('_')
    .filter(Boolean)
    .map((word) =>
      ACRONYMS.has(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)
    )
    .join(' ');
}

/**
 * Newest stable version published on or before `cutoff`, other than the
 * latest one: the reference the weekly run diffs against.
 */
export function selectBaselineVersion(versions, cutoff, latestVersion) {
  const limit = new Date(cutoff).getTime();
  const candidates = versions
    .filter((v) => v.version !== latestVersion && !v.version.includes('-'))
    .filter((v) => new Date(v.publishedAt).getTime() <= limit)
    .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
  return candidates[0] ?? null;
}

/** GitHub URL of the markdown page behind a registry doc, when the source is on GitHub. */
export function docSourceUrl(source, path) {
  if (!source || !path || !/^https:\/\/github\.com\//.test(source)) return '';
  return `${source.replace(/\/$/, '')}/blob/HEAD/${path}`;
}

/** One `yarn add:resource --file` payload, naming fields left for a human. */
export function buildPayload(provider, resource, context) {
  const config = PROVIDERS[provider];
  const type = `${config.typePrefix}${resource.slug}`;
  const id = `${config.idPrefix}${resource.slug.replace(/_/g, '-')}`;
  const category = suggestCategory(resource.subcategory, resource.slug, context.votes);
  return {
    provider,
    id,
    name: humanizeSlug(resource.slug),
    slug: '',
    description: '',
    length: '',
    category: category.key,
    learnUrl: '',
    terraformUrl: `https://registry.terraform.io/providers/${config.namespace}/latest/docs/resources/${resource.slug}`,
    restrictions: '',
    resource: config.resourceIsTerraformType ? type : '',
    entity: '',
    scope: '',
    icon: '',
    terraformCode: '',
    pricingReferenceUrl: '',
    portalUrl: '',
    _detection: {
      terraformType: type,
      subcategory: resource.subcategory,
      categorySource: category.source,
      parent: resource.parent ? `${config.typePrefix}${resource.parent}` : null,
      newInRegistry: resource.isNew,
      idConflict: context.existingIds.has(id),
      registryVersion: context.registryVersion,
      docSource: docSourceUrl(context.source, resource.path),
    },
  };
}

/**
 * Diffs one provider's registry docs with its dataset.
 *
 * - `missing`: registry resources the dataset does not cover;
 * - `topLevel`: the missing ones without a parent resource;
 * - `fresh`: the missing ones absent from the baseline version docs;
 * - `stale`: dataset entries whose resource left the registry.
 */
export function detectProvider({
  provider,
  items,
  latest,
  baseline = null,
  readSnippet,
  existingIds = new Set(),
  categoryKeyOf = () => null,
}) {
  const resources = registryResources(latest.docs);
  const slugs = resources.map((r) => r.slug);
  const known = collectKnownSlugs(provider, items, readSnippet);
  const baselineSlugs = baseline ? new Set(registryResources(baseline.docs).map((r) => r.slug)) : null;
  const votes = buildCategoryVotes(known, resources, items, categoryKeyOf);

  const missing = resources
    .filter((r) => !known.has(r.slug))
    .map((r) => ({
      ...r,
      parent: findParent(r.slug, slugs),
      isNew: baselineSlugs ? !baselineSlugs.has(r.slug) : false,
    }));

  const registrySlugs = new Set(slugs);
  const stale = [...known]
    .filter(([slug]) => !registrySlugs.has(slug))
    .map(([slug, id]) => ({ id, terraformType: `${PROVIDERS[provider].typePrefix}${slug}` }));

  const context = {
    votes,
    existingIds,
    registryVersion: latest.version,
    source: latest.source,
  };
  const payloads = missing.map((r) => buildPayload(provider, r, context));

  return {
    provider,
    label: PROVIDERS[provider].label,
    namespace: PROVIDERS[provider].namespace,
    registryVersion: latest.version,
    baselineVersion: baseline?.version ?? null,
    baselinePublishedAt: baseline?.publishedAt ?? null,
    registryResources: resources.length,
    datasetResources: items.length,
    covered: known.size - stale.length,
    payloads,
    stale,
    counts: {
      missing: payloads.length,
      topLevel: payloads.filter((p) => !p._detection.parent).length,
      fresh: payloads.filter((p) => p._detection.newInRegistry).length,
      stale: stale.length,
    },
  };
}

/** Payloads of a result restricted to a scope (`new`, `top-level` or `all`). */
export function selectPayloads(result, scope) {
  if (scope === 'new') return result.payloads.filter((p) => p._detection.newInRegistry);
  if (scope === 'top-level') return result.payloads.filter((p) => !p._detection.parent);
  return result.payloads;
}

/** Title of the weekly issue of a provider. */
export function issueTitle(result) {
  const n = result.counts.fresh;
  return `${result.label}: ${n} new Terraform resource${n === 1 ? '' : 's'} detected`;
}

export const ISSUE_MARKER = (provider) => `<!-- detect-new-resources:${provider} -->`;

/** Markdown body of the weekly issue, kept under GitHub's 65 536 characters. */
export function renderIssue(result, { maxLength = 60000 } = {}) {
  const lines = [ISSUE_MARKER(result.provider), ''];
  const since = result.baselineVersion
    ? `since \`${result.baselineVersion}\` (${result.baselinePublishedAt?.slice(0, 10)})`
    : 'since the previous run (no baseline version found)';

  lines.push(
    `Weekly diff between the Terraform registry (\`${result.namespace}\` \`${result.registryVersion}\`) and \`src/app/data/${result.provider}.ts\`.`,
    'Nothing is committed automatically: pick what deserves a cell, fill the naming fields, then add it with `yarn add:resource --file` (see the *add-cloud-resource* skill).',
    '',
    '| | Count |',
    '| --- | ---: |',
    `| Resources in the registry | ${result.registryResources} |`,
    `| Covered by the table | ${result.covered} |`,
    `| **New in the registry ${since}** | **${result.counts.fresh}** |`,
    `| Missing from the table | ${result.counts.missing} |`,
    `| ... of which top-level (no parent resource) | ${result.counts.topLevel} |`,
    `| Table entries whose resource left the registry | ${result.counts.stale} |`,
    '',
    '```bash',
    `yarn detect:resources --provider ${result.provider} --since-days 7 --scope new --out detected.json`,
    '```',
    ''
  );

  const fresh = result.payloads.filter((p) => p._detection.newInRegistry);
  lines.push(`## New in the registry ${since}`, '');
  if (fresh.length === 0) {
    lines.push('Nothing new this week.', '');
  } else {
    lines.push('| Resource | Subcategory | Suggested category | Parent |', '| --- | --- | --- | --- |');
    for (const p of fresh) {
      const d = p._detection;
      lines.push(
        `| [\`${d.terraformType}\`](${p.terraformUrl}) | ${d.subcategory || '-'} | ${p.category} (${d.categorySource}) | ${d.parent ? `\`${d.parent}\`` : '-'} |`
      );
    }
    lines.push('');
  }

  if (result.stale.length > 0) {
    lines.push('## Table entries whose resource left the registry', '');
    for (const s of result.stale) lines.push(`- \`${s.id}\` (\`${s.terraformType}\`)`);
    lines.push('');
  }

  const groups = new Map();
  for (const p of result.payloads.filter((x) => !x._detection.parent)) {
    const key = p._detection.subcategory || '(no subcategory)';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p._detection.terraformType);
  }
  const footer = '\n_Truncated: run the command above for the full list._\n';
  lines.push(
    `## Backlog: top-level resources missing from the table (${result.counts.topLevel})`,
    '',
    '<details><summary>By registry subcategory</summary>',
    '',
    ''
  );
  let body = lines.join('\n');
  let truncated = false;
  for (const [subcategory, types] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
    const entry = `- **${subcategory}** (${types.length}): ${types.map((t) => `\`${t}\``).join(', ')}\n`;
    if (body.length + entry.length + footer.length + 20 > maxLength) {
      truncated = true;
      break;
    }
    body += entry;
  }
  body += '\n</details>\n';
  if (truncated) body += footer;
  return body;
}

/** Plain-text summary printed by the CLI. */
export function renderSummary(results, { verbose = false } = {}) {
  const lines = ['', 'Terraform registry vs. datasets', ''];
  for (const r of results) {
    lines.push(
      `  ${r.provider.padEnd(9)} ${`${r.namespace} ${r.registryVersion}`.padEnd(30)} ` +
        `${String(r.registryResources).padStart(5)} in the registry, ${String(r.covered).padStart(3)} covered, ` +
        `${String(r.counts.missing).padStart(5)} missing (${r.counts.topLevel} top-level), ` +
        `${r.counts.fresh} new since ${r.baselineVersion ?? '-'}, ${r.counts.stale} stale`
    );
  }
  for (const r of results) {
    const fresh = r.payloads.filter((p) => p._detection.newInRegistry);
    const shown = verbose ? r.payloads.filter((p) => !p._detection.parent) : fresh;
    if (shown.length === 0 && r.stale.length === 0) continue;
    lines.push('', `  ${r.label}`);
    for (const p of shown) {
      const d = p._detection;
      lines.push(
        `    ${d.newInRegistry ? '+' : ' '} ${d.terraformType.padEnd(50)} ${p.category.padEnd(16)} ${d.subcategory}`
      );
    }
    for (const s of r.stale) {
      lines.push(`    ! ${s.terraformType.padEnd(50)} left the registry (${s.id})`);
    }
  }
  lines.push('');
  return lines.join('\n');
}
