/* src/lib/data-audit.ts */

import { Categories } from '@/app/constants';
import * as azureData from '@/app/data/azure';
import * as awsData from '@/app/data/aws';
import * as googleData from '@/app/data/google';
import * as ovhData from '@/app/data/ovh';
import * as scalewayData from '@/app/data/scaleway';
import type { Item } from '@/app/data/azure';
import {
  GUIDANCE as PRIVATE_ENDPOINT_GUIDANCE,
  RELATED_TARGETS,
  getPrivateEndpoints,
} from '@/lib/private-endpoints';
import { versionGap, type SyncFile } from '@/lib/provider-sync';
import { PRICE_MAPPED_IDS } from '@/lib/price-catalog';

export type Severity = 'error' | 'warning' | 'info';

export type Finding = {
  severity: Severity;
  rule: string;
  provider: string;
  resourceId?: string;
  resourceName?: string;
  message: string;
};

export type ProviderStats = {
  provider: string;
  resources: number;
  columns: number;
  categories: string[];
  errors: number;
  warnings: number;
  infos: number;
};

export type AuditReport = {
  generatedAt: string;
  totals: {
    providers: number;
    resources: number;
    errors: number;
    warnings: number;
    infos: number;
  };
  providers: ProviderStats[];
  findings: Finding[];
};

/** Every dataset the audit walks through, keyed by provider id. */
export const providerDatasets: Record<string, { columns: { items: Item[] }[] }> =
  {
    azure: azureData,
    aws: awsData,
    google: googleData,
    ovh: ovhData,
    scaleway: scalewayData,
  };

/** Expected id prefix per provider (azure keeps its historical bare ids). */
const ID_PREFIXES: Record<string, string | null> = {
  azure: null,
  aws: 'aws-',
  google: 'gcp-',
  ovh: 'ovh-',
  scaleway: 'scaleway-',
};

/**
 * Words that must not show up in another provider's dataset. This is what
 * catches a resource copy-pasted from one provider file into another.
 */
const FOREIGN_KEYWORDS: Record<string, string[]> = {
  azure: ['azure', 'microsoft'],
  aws: ['aws', 'amazon'],
  google: ['google cloud', 'gcp'],
  ovh: ['ovhcloud', 'ovh'],
  scaleway: ['scaleway'],
};

/** Terraform registry namespace expected in `terraformUrl`, per provider. */
const TERRAFORM_NAMESPACES: Record<string, string[]> = {
  azure: ['/hashicorp/azurerm/'],
  aws: ['/hashicorp/aws/'],
  google: ['/hashicorp/google/', '/hashicorp/google-beta/'],
  ovh: ['/ovh/ovh/'],
  scaleway: ['/scaleway/scaleway/'],
};

/** Registry address of the default Terraform provider of each dataset. */
export const TERRAFORM_SOURCES: Record<string, string> = Object.fromEntries(
  Object.entries(TERRAFORM_NAMESPACES).map(([provider, namespaces]) => [
    provider,
    namespaces[0].replace(/^\/|\/$/g, ''),
  ])
);

/** Missing one of these breaks the table or the resource route. */
const CRITICAL_FIELDS: (keyof Item)[] = ['id', 'name', 'slug', 'category'];

/** Missing one of these only leaves a gap in the sidebar. */
const EXPECTED_FIELDS: (keyof Item)[] = [
  'description',
  'length',
  'learnUrl',
  'terraformUrl',
  'restrictions',
];

const KNOWN_CATEGORIES = new Set<string>(Object.values(Categories));

/**
 * Naming prefixes shared on purpose, per provider. The official abbreviation
 * (Microsoft's Cloud Adoption Framework list for Azure) is given per resource
 * type, and some tiles split one type in two: the Windows and Linux scale sets
 * are both `Microsoft.Compute/virtualMachineScaleSets`, abbreviated `vmss`.
 * The resource ids are listed so that a third resource taking the same prefix
 * is still reported by the `duplicate-slug` rule.
 */
export const SHARED_SLUGS: Record<string, Record<string, string[]>> = {
  azure: {
    'vmss-': ['virtual-machine-scale-set-windows', 'virtual-machine-scale-set-linux'],
    // CAF abbreviates both Foundry project kinds (new and hub-based) `proj`.
    'proj-': ['microsoft-foundry-project', 'microsoft-foundry-hub-project'],
  },
};

/**
 * Snippet directories under public/<provider>/code/ and the extension the
 * resource route reads there: public/<provider>/code/<language>/<id>.<ext>.
 */
export const SNIPPET_EXTENSIONS: Record<string, string> = {
  terraform: '.tf',
  bicep: '.bicep',
  arm: '.json',
};

export type AuditOptions = {
  /**
   * Returns false when the icon file cannot be found on disk. Only the server
   * can answer that, so the check is skipped when the callback is absent.
   */
  iconExists?: (provider: string, iconPath: string) => boolean;
  /**
   * Lists the file names of public/<provider>/code/<language>/ (empty when the
   * directory does not exist). Skipped like `iconExists` when absent.
   */
  listSnippetFiles?: (provider: string, language: string) => string[];
  /**
   * Parsed public/<provider>/code/sync.json, written by the collectors.
   * Undefined when the file is missing: the sync rules are then skipped.
   */
  readSync?: (provider: string) => SyncFile | undefined;
  /**
   * Latest published release per registry address (`hashicorp/azurerm` ->
   * `4.50.0`). Needs the network, so only the admin route and
   * `validate:data --online` pass it; `provider-version-outdated` is skipped
   * otherwise and CI stays offline.
   */
  latestReleases?: Record<string, string>;
};

export function auditProviders(options: AuditOptions = {}): AuditReport {
  const findings: Finding[] = [];
  const providers: ProviderStats[] = [];
  const idOwners = new Map<string, string[]>();
  let totalResources = 0;

  for (const [provider, dataset] of Object.entries(providerDatasets)) {
    const items = dataset.columns.flatMap((column) => column.items);
    const slugs = new Map<string, string[]>();
    const categories = new Set<string>();

    totalResources += items.length;

    const push = (
      severity: Severity,
      rule: string,
      item: Item | null,
      message: string
    ) =>
      findings.push({
        severity,
        rule,
        provider,
        resourceId: item?.id,
        resourceName: item?.name,
        message,
      });

    if (items.length === 0) {
      push('error', 'empty-dataset', null, 'This provider has no resource.');
    }

    // Providers with a live price source map their resources to it: a mapping
    // whose id is gone is never used, and an unmapped resource only shows a link.
    const mappedIds = PRICE_MAPPED_IDS[provider];
    const priceMapped = mappedIds ? new Set(mappedIds) : null;
    if (mappedIds) {
      const ids = new Set(items.map((item) => item.id));
      for (const id of mappedIds.filter((mapped) => !ids.has(mapped))) {
        findings.push({
          severity: 'error',
          rule: 'orphan-price-mapping',
          provider,
          resourceId: id,
          message: `The price mapping "${id}" in src/lib/price-mappings/ (or FREE_RESOURCES in src/lib/price-catalog.ts) matches no resource id.`,
        });
      }
    }

    for (const item of items) {
      idOwners.set(item.id, [...(idOwners.get(item.id) ?? []), provider]);
      slugs.set(item.slug, [...(slugs.get(item.slug) ?? []), item.id]);
      categories.add(item.category);

      const isEmpty = (field: keyof Item) => {
        const value = item[field];
        return value === undefined || value === null || String(value).trim() === '';
      };

      for (const field of CRITICAL_FIELDS) {
        if (isEmpty(field)) {
          push('error', 'missing-field', item, `\`${field}\` is empty.`);
        }
      }

      for (const field of EXPECTED_FIELDS) {
        if (isEmpty(field)) {
          push('warning', 'incomplete-field', item, `\`${field}\` is empty.`);
        }
      }

      if (!KNOWN_CATEGORIES.has(item.category)) {
        push(
          'error',
          'unknown-category',
          item,
          `Category "${item.category}" is not declared in the Categories enum.`
        );
      }

      const prefix = ID_PREFIXES[provider];
      if (prefix && !item.id.startsWith(prefix)) {
        push(
          'warning',
          'id-prefix',
          item,
          `The id should start with "${prefix}" to stay unique across providers.`
        );
      }

      if (item.id !== item.id.toLowerCase() || /\s/.test(item.id)) {
        push(
          'error',
          'id-format',
          item,
          'The id must be lowercase and must not contain spaces (it is used in the URL).'
        );
      }

      if (item.slug && !item.slug.endsWith('-')) {
        push(
          'info',
          'slug-format',
          item,
          `The naming prefix "${item.slug}" usually ends with a hyphen.`
        );
      }

      if (item.length && !/^(\d+-\d+|\d+|N\/A)$/i.test(item.length.trim())) {
        push(
          'warning',
          'length-format',
          item,
          `\`length\` should look like "3-24" or "N/A" (found "${item.length}").`
        );
      }

      for (const [field, value] of Object.entries({
        learnUrl: item.learnUrl,
        terraformUrl: item.terraformUrl,
        portalUrl: item.portalUrl,
        pricingReferenceUrl: item.pricingReferenceUrl,
      })) {
        if (!value || value === 'Free') continue;
        if (!/^https:\/\//.test(value)) {
          push(
            'warning',
            'url-scheme',
            item,
            `\`${field}\` should be an https URL (found "${value}").`
          );
        }
      }

      const namespaces = TERRAFORM_NAMESPACES[provider];
      if (
        namespaces &&
        item.terraformUrl &&
        item.terraformUrl.includes('registry.terraform.io') &&
        !namespaces.some((namespace) => item.terraformUrl.includes(namespace))
      ) {
        push(
          'error',
          'terraform-namespace',
          item,
          `\`terraformUrl\` does not point to the ${provider} Terraform provider (${namespaces.join(
            ' or '
          )}).`
        );
      }

      const haystack = `${item.name} ${item.description}`.toLowerCase();
      for (const [otherProvider, keywords] of Object.entries(FOREIGN_KEYWORDS)) {
        if (otherProvider === provider) continue;
        const hit = keywords.find((keyword) => haystack.includes(keyword));
        if (hit) {
          push(
            'warning',
            'foreign-content',
            item,
            `The description mentions "${hit}": is this resource really a ${provider} one?`
          );
          break;
        }
      }

      if (!item.icon) {
        push(
          'info',
          'missing-icon',
          item,
          'No icon declared: the cell is rendered without an icon.'
        );
      } else if (options.iconExists && !options.iconExists(provider, item.icon)) {
        push(
          'warning',
          'icon-not-found',
          item,
          `Icon file "${item.icon}" was not found under public/.`
        );
      }

      if (!item.terraformCode || item.terraformCode.trim() === '') {
        push(
          'info',
          'missing-terraform-code',
          item,
          'No Terraform snippet: the resource page will show an empty code block.'
        );
      }

      if (!item.pricingReferenceUrl) {
        push('info', 'missing-pricing', item, 'No pricing reference URL.');
      }

      if (!item.portalUrl) {
        push('info', 'missing-portal', item, 'No portal/console URL.');
      }

      if (priceMapped && !priceMapped.has(item.id)) {
        push(
          'info',
          'no-price-mapping',
          item,
          'No price mapping in src/lib/price-mappings/: the sheet only links to the pricing page.'
        );
      }
    }

    // Private endpoints: the Microsoft snapshot wins over `dnsConfiguration`,
    // and the parent targets and notes are keyed by id.
    if (provider === 'azure') {
      for (const item of items) {
        const info = getPrivateEndpoints(item);
        if (item.dnsConfiguration && info?.source === 'microsoft') {
          push(
            'warning',
            'superseded-dns-configuration',
            item,
            `\`dnsConfiguration\` is ignored: the Microsoft DNS snapshot covers ${info.target ?? 'this resource'}. ` +
              'Remove the field.'
          );
        }
      }
      const ids = new Set(items.map((item) => item.id));
      for (const id of [...Object.keys(RELATED_TARGETS), ...Object.keys(PRIVATE_ENDPOINT_GUIDANCE)]) {
        if (ids.has(id)) continue;
        push(
          'warning',
          'stale-private-endpoint-mapping',
          null,
          `src/lib/private-endpoints.ts maps "${id}", which matches no Azure resource id: renamed or deleted resource?`
        );
      }
    }

    // A snippet whose name matches no id is never read: the resource was
    // renamed or deleted and the collector left its file behind.
    if (options.listSnippetFiles) {
      const ids = new Set(items.map((item) => item.id));
      for (const [language, extension] of Object.entries(SNIPPET_EXTENSIONS)) {
        for (const file of options.listSnippetFiles(provider, language)) {
          const id = file.endsWith(extension)
            ? file.slice(0, -extension.length)
            : null;
          if (id !== null && ids.has(id)) continue;
          push(
            'warning',
            'orphan-snippet',
            null,
            `Snippet file "public/${provider}/code/${language}/${file}" matches no resource id ` +
              `(expected <id>${extension}): renamed or deleted resource?`
          );
        }
      }
    }

    const sync = options.readSync?.(provider)?.terraform;
    if (sync) {
      const byId = new Map(items.map((item) => [item.id, item]));

      // Never an error: CI must not break because a vendor published a release.
      const latest = options.latestReleases?.[sync.provider.source];
      const gap = versionGap(sync.version, latest);
      if (gap === 'major' || gap === 'minor' || gap === 'patch') {
        push(
          gap === 'major' ? 'warning' : 'info',
          'provider-version-outdated',
          null,
          `The Terraform snippets were collected from ${sync.provider.source} ${sync.version}, ` +
            `the latest release is ${latest} (${gap} version behind): run the collector.`
        );
      }

      for (const [id, facts] of Object.entries(sync.resources)) {
        const item = byId.get(id) ?? null;
        if (!item) continue; // Removed since the last run: orphan-snippet reports the file.
        if (facts.deprecated) {
          const replacement = facts.deprecated.replacement
            ? ` Replacement named by the documentation: \`${facts.deprecated.replacement}\`.`
            : '';
          push(
            'warning',
            'deprecated-resource',
            item,
            `\`${facts.type}\` is deprecated in the provider documentation.${replacement}`
          );
        }
        if (facts.error) {
          push(
            'info',
            'snippet-not-collected',
            item,
            `The last collection could not refresh the snippet of \`${facts.type}\` (${facts.error}).`
          );
        }
      }
    }

    for (const [slug, owners] of Array.from(slugs.entries())) {
      const shared = SHARED_SLUGS[provider]?.[slug] ?? [];
      if (owners.length > 1 && !owners.every((owner) => shared.includes(owner))) {
        findings.push({
          severity: 'warning',
          rule: 'duplicate-slug',
          provider,
          resourceId: owners[0],
          message: `The naming prefix "${slug}" is shared by ${owners.length} resources (${owners.join(
            ', '
          )}).`,
        });
      }
    }

    const providerFindings = findings.filter((f) => f.provider === provider);
    providers.push({
      provider,
      resources: items.length,
      columns: dataset.columns.length,
      categories: Array.from(categories).sort(),
      errors: providerFindings.filter((f) => f.severity === 'error').length,
      warnings: providerFindings.filter((f) => f.severity === 'warning').length,
      infos: providerFindings.filter((f) => f.severity === 'info').length,
    });
  }

  // Ids are resolved globally by /resource/[id], so a duplicate hides a resource.
  for (const [id, owners] of Array.from(idOwners.entries())) {
    if (owners.length > 1) {
      findings.push({
        severity: 'error',
        rule: 'duplicate-id',
        provider: owners.join(', '),
        resourceId: id,
        message: `The id "${id}" is used by several providers (${owners.join(
          ', '
        )}): only the first one is reachable at /resource/${id}.`,
      });
    }
  }

  const severityRank: Record<Severity, number> = {
    error: 0,
    warning: 1,
    info: 2,
  };
  findings.sort(
    (a, b) =>
      severityRank[a.severity] - severityRank[b.severity] ||
      a.provider.localeCompare(b.provider) ||
      a.rule.localeCompare(b.rule)
  );

  return {
    generatedAt: new Date().toISOString(),
    totals: {
      providers: providers.length,
      resources: totalResources,
      errors: findings.filter((f) => f.severity === 'error').length,
      warnings: findings.filter((f) => f.severity === 'warning').length,
      infos: findings.filter((f) => f.severity === 'info').length,
    },
    providers,
    findings,
  };
}
