#!/usr/bin/env node
/* scripts/detect-new-resources.mjs
 *
 * Lists the Terraform resources of each provider from the public registry,
 * removes the ones a dataset already covers (matched on the resource type of
 * `terraformUrl`), and reports the rest. Nothing is written to the datasets:
 * the output is a payload array for `yarn add:resource --file`, to curate by
 * hand first (naming fields are never guessed).
 *
 *   node scripts/detect-new-resources.mjs                        # summary of every provider
 *   node scripts/detect-new-resources.mjs --provider aws,ovh     # some providers only
 *   node scripts/detect-new-resources.mjs --since-days 7         # "new" = absent from the
 *                                                                # release that was current 7 days ago
 *   node scripts/detect-new-resources.mjs --out detected.json    # payloads (default scope: top-level)
 *   node scripts/detect-new-resources.mjs --scope new --out -    # payloads on stdout
 *   node scripts/detect-new-resources.mjs --report-dir report    # issue bodies + summary.json (CI)
 *   node scripts/detect-new-resources.mjs --json                 # full machine readable result
 *   node scripts/detect-new-resources.mjs --verbose              # list every top-level candidate
 */

import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadTsModule } from './lib/load-ts.mjs';
import {
  PROVIDERS,
  SCOPES,
  detectProvider,
  flattenItems,
  issueTitle,
  renderIssue,
  renderSummary,
  selectBaselineVersion,
  selectPayloads,
} from './lib/detect-resources.mjs';

const REGISTRY = 'https://registry.terraform.io';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback = null) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** GET a registry JSON document, retrying transient network errors. */
async function getJson(url, attempts = 5) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(60_000),
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      if (attempt >= attempts) throw new Error(`${url}: ${error.message}`);
      await sleep(1000 * attempt);
    }
  }
}

async function fetchProviderVersions(namespace) {
  const document = await getJson(`${REGISTRY}/v2/providers/${namespace}?include=provider-versions`);
  return (document?.included ?? [])
    .filter((entry) => entry.type === 'provider-versions')
    .map((entry) => ({
      version: entry.attributes.version,
      publishedAt: entry.attributes['published-at'],
    }));
}

async function fetchRegistry(provider, sinceDays) {
  const { namespace } = PROVIDERS[provider];
  const latest = await getJson(`${REGISTRY}/v1/providers/${namespace}`);
  if (!latest?.docs) throw new Error(`No documentation found for ${namespace}.`);

  let baseline = null;
  if (sinceDays !== null) {
    const cutoff = new Date(Date.now() - sinceDays * 86_400_000);
    const versions = await fetchProviderVersions(namespace);
    const reference = selectBaselineVersion(versions, cutoff, latest.version);
    if (reference) {
      const document = await getJson(`${REGISTRY}/v1/providers/${namespace}/${reference.version}`);
      if (document?.docs) baseline = { ...reference, docs: document.docs };
    }
  } else if (option('since-version')) {
    const version = option('since-version');
    const document = await getJson(`${REGISTRY}/v1/providers/${namespace}/${version}`);
    if (!document?.docs) throw new Error(`${namespace} ${version} not found in the registry.`);
    baseline = { version, publishedAt: document.published_at, docs: document.docs };
  }
  return { latest, baseline };
}

function snippetReader(provider) {
  const directory = path.join(ROOT, 'public', provider, 'code', 'terraform');
  return (id) => {
    const file = path.join(directory, `${id}.tf`);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  };
}

function writeOutput(target, text) {
  if (target === '-') process.stdout.write(text);
  else fs.writeFileSync(path.resolve(target), text);
}

async function main() {
  const requested = (option('provider') ?? Object.keys(PROVIDERS).join(','))
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const unknown = requested.filter((p) => !PROVIDERS[p]);
  if (unknown.length > 0) {
    throw new Error(`Unknown provider ${unknown.join(', ')} (${Object.keys(PROVIDERS).join(', ')}).`);
  }

  const scope = option('scope', 'top-level');
  if (!SCOPES.includes(scope)) throw new Error(`--scope must be one of ${SCOPES.join(', ')}.`);
  const sinceDaysOption = option('since-days');
  const sinceDays = sinceDaysOption === null ? (option('since-version') ? null : 7) : Number(sinceDaysOption);
  if (sinceDays !== null && !(sinceDays >= 0)) throw new Error('--since-days expects a number of days.');

  const out = option('out');
  const reportDir = option('report-dir');
  // Keep stdout clean for `--out -` and `--json`.
  const log = out === '-' || flag('json') ? (m) => console.error(m) : (m) => console.log(m);

  const { Categories } = loadTsModule(path.join(ROOT, 'src', 'app', 'constants.ts'));
  const keyByLabel = new Map(Object.entries(Categories).map(([key, label]) => [label, key]));
  const { providerDatasets } = loadTsModule(path.join(ROOT, 'src', 'lib', 'data-audit.ts'));
  const existingIds = new Set(
    Object.values(providerDatasets).flatMap((dataset) => flattenItems(dataset.columns).map((i) => i.id))
  );

  const results = [];
  for (const provider of requested) {
    log(`Fetching ${PROVIDERS[provider].namespace}...`);
    const { latest, baseline } = await fetchRegistry(provider, sinceDays);
    results.push(
      detectProvider({
        provider,
        items: flattenItems(providerDatasets[provider]?.columns),
        latest,
        baseline,
        readSnippet: snippetReader(provider),
        existingIds,
        categoryKeyOf: (label) => keyByLabel.get(label) ?? null,
      })
    );
  }

  if (flag('json')) {
    console.log(JSON.stringify(results, null, 2));
  } else {
    log(renderSummary(results, { verbose: flag('verbose') }));
  }

  if (out) {
    const payloads = results.flatMap((r) => selectPayloads(r, scope));
    writeOutput(out, `${JSON.stringify(payloads, null, 2)}\n`);
    if (out !== '-') {
      log(`Wrote ${payloads.length} payload(s) (scope: ${scope}) to ${out}.`);
      log('Curate them (delete the sub-resources, fill slug, length, restrictions, description,');
      log('learnUrl, check category), then run: yarn add:resource --file ' + out);
    }
  }

  if (reportDir) {
    fs.mkdirSync(reportDir, { recursive: true });
    const summary = {};
    for (const r of results) {
      fs.writeFileSync(path.join(reportDir, `${r.provider}.md`), renderIssue(r));
      fs.writeFileSync(
        path.join(reportDir, `${r.provider}.new.json`),
        `${JSON.stringify(selectPayloads(r, 'new'), null, 2)}\n`
      );
      summary[r.provider] = {
        title: issueTitle(r),
        registryVersion: r.registryVersion,
        baselineVersion: r.baselineVersion,
        ...r.counts,
      };
    }
    fs.writeFileSync(path.join(reportDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
    log(`Wrote the issue bodies and summary.json to ${reportDir}.`);
  }
}

main().catch((error) => {
  console.error(`\n${error.message}\n`);
  process.exit(1);
});
