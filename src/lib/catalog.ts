/* src/lib/catalog.ts */

/**
 * Read-only view of every provider dataset, used by the MCP server. The
 * provider list comes from `providerDatasets` so that `yarn add:provider`
 * keeps covering every place that must know a provider.
 */

import type { Item } from '@/app/data/azure';
import { providerDatasets } from '@/lib/data-audit';
import { parseTerraformUrl } from '@/lib/snippet-versions';
import { getPrivateEndpoints as resolvePrivateEndpoints } from '@/lib/private-endpoints';
import type { Guidance, PrivateEndpointRecord } from '@/lib/private-endpoint-types';

export type CatalogEntry = { provider: string; item: Item };

/** Display names; a provider missing here falls back to its id. */
const PROVIDER_NAMES: Record<string, string> = {
  azure: 'Azure',
  aws: 'AWS',
  google: 'Google Cloud',
  ovh: 'OVHcloud',
  scaleway: 'Scaleway',
};

export const providerIds = Object.keys(providerDatasets);

export function providerName(provider: string): string {
  return PROVIDER_NAMES[provider] ?? provider;
}

export const catalog: CatalogEntry[] = Object.entries(providerDatasets).flatMap(
  ([provider, dataset]) =>
    dataset.columns.flatMap((column) =>
      column.items.map((item) => ({ provider, item }))
    )
);

const byId = new Map(catalog.map((entry) => [entry.item.id, entry]));

/** Ids are globally unique (`yarn validate:data` enforces it). */
export function findResource(id: string): CatalogEntry | undefined {
  return byId.get(id);
}

export function normalize(value: string | undefined): string {
  return (value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Azure resource type (`Microsoft.X/y`), empty for the other providers. */
export function armType(item: Item): string {
  return [item.resource, item.entity].filter(Boolean).join('/');
}

export function terraformResourceType(item: Item): string {
  return parseTerraformUrl(item.terraformUrl)?.resourceType ?? '';
}

export type SearchOptions = { provider?: string; limit?: number };

/**
 * Ranks the resources matching a free-text query: an exact field match (id,
 * name, abbreviation, resource type, category) first, then a partial field
 * match, then every word found somewhere, description and provider included.
 */
export function searchCatalog(query: string, options: SearchOptions = {}) {
  const term = normalize(query);
  const words = term.split(' ').filter(Boolean);
  const limit = options.limit ?? 10;
  if (!term) return { total: 0, matches: [] as CatalogEntry[] };

  const ranked = catalog
    .filter((entry) => !options.provider || entry.provider === options.provider)
    .map((entry) => {
      const { item, provider } = entry;
      const fields = [
        item.id,
        item.name,
        item.slug,
        armType(item),
        terraformResourceType(item),
        item.category,
      ]
        .map(normalize)
        .filter(Boolean);
      const searchable = [
        ...fields,
        normalize(item.description),
        normalize(provider),
        normalize(providerName(provider)),
      ].join(' ');
      const score = fields.includes(term)
        ? 4
        : fields.some((field) => field.includes(term))
          ? 3
          : words.every((word) => searchable.includes(word))
            ? 1
            : 0;
      return { entry, score };
    })
    .filter((row) => row.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score || a.entry.item.name.localeCompare(b.entry.item.name)
    );

  return {
    total: ranked.length,
    matches: ranked.slice(0, limit).map((row) => row.entry),
  };
}

export const CLOUDS = ['Commercial', 'Government', 'China'] as const;
export type Cloud = (typeof CLOUDS)[number];

export type { PrivateEndpointRecord } from '@/lib/private-endpoint-types';

export type PrivateEndpoints = {
  /** Records per cloud, one per group of the Microsoft table; a cloud without records is absent. */
  clouds: Partial<Record<Cloud, PrivateEndpointRecord[]>>;
  /** ARM type the private endpoint is created on. */
  target?: string;
  /** True when that target is a parent resource, not the resource itself. */
  related: boolean;
  /** Advice for resources with a caveat or no DNS record of their own. */
  note?: Guidance;
  /** `microsoft` for the snapshot of the Microsoft page, `catalog` for `dnsConfiguration`. */
  source: 'microsoft' | 'catalog';
};

const CLOUD_KEYS = { Commercial: 'commercial', Government: 'government', China: 'china' } as const;

/**
 * Private endpoint data of a resource, from the same resolver as the resource
 * sheet (Microsoft DNS snapshot first, `dnsConfiguration` as a fallback), with
 * the cloud names the MCP tools use.
 */
export function getPrivateEndpoints(item: Item): PrivateEndpoints | undefined {
  const info = resolvePrivateEndpoints(item);
  if (!info) return undefined;
  const clouds: PrivateEndpoints['clouds'] = {};
  for (const cloud of CLOUDS) {
    const records = info.clouds[CLOUD_KEYS[cloud]];
    if (records?.length) clouds[cloud] = records;
  }
  return { clouds, target: info.target, related: info.related, note: info.note, source: info.source };
}
