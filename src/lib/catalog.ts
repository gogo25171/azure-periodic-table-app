/* src/lib/catalog.ts */

/**
 * Read-only view of every provider dataset, used by the MCP server. The
 * provider list comes from `providerDatasets` so that `yarn add:provider`
 * keeps covering every place that must know a provider.
 */

import type { Item } from '@/app/data/azure';
import { providerDatasets } from '@/lib/data-audit';
import { parseTerraformUrl } from '@/lib/snippet-versions';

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

export type PrivateEndpointRecord = {
  subresources: string[];
  privateDnsZones: string[];
  publicDnsForwarders: string[];
};

export type PrivateEndpoints = {
  clouds: Partial<Record<Cloud, PrivateEndpointRecord>>;
  /** Owning resource when the endpoint is created on a parent (not in this dataset yet). */
  target?: string;
  related?: string;
  /** Guidance when there is no DNS record (not in this dataset yet). */
  note?: string;
};

const CLOUD_KEYS = { Commercial: 'commercial', Government: 'government', China: 'china' } as const;

/**
 * Private endpoint data of a resource. Today it is read from the inline
 * `dnsConfiguration` of the dataset; this is the only function to change if
 * the data moves to a dedicated file (e.g. the author's `private-endpoints.ts`).
 */
export function getPrivateEndpoints(item: Item): PrivateEndpoints | undefined {
  const dns = item.dnsConfiguration;
  if (!dns) return undefined;
  const clouds: PrivateEndpoints['clouds'] = {};
  for (const cloud of CLOUDS) {
    const entry = dns[CLOUD_KEYS[cloud]];
    if (!entry) continue;
    const record = {
      subresources: entry.subresourceNames ?? [],
      privateDnsZones: entry.privateDnsZoneNames ?? [],
      publicDnsForwarders: entry.publicDnsForwarderNames ?? [],
    };
    if (record.subresources.length || record.privateDnsZones.length) {
      clouds[cloud] = record;
    }
  }
  return Object.keys(clouds).length ? { clouds } : undefined;
}
