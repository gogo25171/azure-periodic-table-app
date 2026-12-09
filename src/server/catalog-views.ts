/* src/server/catalog-views.ts */

import {
  armType,
  catalog,
  findResource,
  getPrivateEndpoints,
  providerIds,
  providerName,
  searchCatalog,
  terraformResourceType,
  type CatalogEntry,
  type Cloud,
} from '@/lib/catalog';
import { readExample, type ExampleFormat } from './catalog-example';

/**
 * JSON views of the catalog shared by the MCP tools and the REST API, so both
 * answer with the same fields. `siteUrl` is the public address of the site,
 * without trailing slash, used for the resource page links.
 */

export function resourcePage(siteUrl: string, id: string): string {
  return `${siteUrl}/resource/${encodeURIComponent(id)}`;
}

/** One line of a search result. */
export function resourceSummary({ provider, item }: CatalogEntry, siteUrl: string) {
  return {
    id: item.id,
    name: item.name,
    provider: providerName(provider),
    category: item.category,
    abbreviation: item.slug,
    url: resourcePage(siteUrl, item.id),
  };
}

export type ResourceSummary = ReturnType<typeof resourceSummary>;

export type SearchInput = {
  /** Free text; empty lists the catalog in its display order. */
  query?: string;
  provider?: string;
  limit: number;
  offset?: number;
};

/** Ranked search (see searchCatalog), or the whole catalog without a query. */
export function searchResources({ query, provider, limit, offset = 0 }: SearchInput, siteUrl: string) {
  const term = query?.trim() ?? '';
  let total: number;
  let entries: CatalogEntry[];
  if (term) {
    const found = searchCatalog(term, { provider, limit: offset + limit });
    total = found.total;
    entries = found.matches.slice(offset);
  } else {
    const all = catalog.filter((entry) => !provider || entry.provider === provider);
    total = all.length;
    entries = all.slice(offset, offset + limit);
  }
  return { total, matches: entries.map((entry) => resourceSummary(entry, siteUrl)) };
}

/** The providers of the catalog with their number of resources. */
export function listProviders() {
  return providerIds.map((id) => ({
    id,
    name: providerName(id),
    resources: catalog.filter((entry) => entry.provider === id).length,
  }));
}

export type DetailOptions = { cloud?: Cloud; example?: ExampleFormat };

/**
 * Full entry of a resource, as `get_resource` returns it, or undefined for an
 * unknown id. Retired resources return their lifecycle notice instead of code.
 */
export async function resourceDetail(id: string, { cloud, example }: DetailOptions, siteUrl: string) {
  const entry = findResource(id);
  if (!entry) return undefined;
  const { provider, item } = entry;
  const networking = getPrivateEndpoints(item);
  const clouds = networking?.clouds ?? {};
  const records = cloud ? { [cloud]: clouds[cloud] ?? null } : clouds;
  const retired = /^(Retired|Discontinued)/i.test(item.lifecycle ?? '');
  const exampleCode = example && !retired ? await readExample(provider, item, example) : '';
  return {
    id: item.id,
    name: item.name,
    provider: providerName(provider),
    category: item.category,
    description: item.description,
    url: resourcePage(siteUrl, item.id),
    documentation: item.learnUrl || undefined,
    pricing: item.pricingReferenceUrl || undefined,
    lifecycle: item.lifecycle,
    resourceType: armType(item) || undefined,
    terraform: {
      resource: terraformResourceType(item) || undefined,
      documentation: item.terraformUrl || undefined,
    },
    naming: {
      abbreviation: item.slug,
      length: item.length,
      restrictions: item.restrictions,
      scope: item.scope,
      source: item.namingSource,
    },
    ...(provider === 'azure' && {
      privateEndpoints: {
        target: networking?.target,
        relatedResource: networking?.related,
        records,
        guidance: networking?.note,
        source: networking?.source,
        coverage:
          'An empty mapping means the catalog has no published DNS records for this selection. Consult the service documentation for support.',
        reference: 'https://learn.microsoft.com/en-us/azure/private-link/private-endpoint-dns',
      },
    }),
    ...(example && {
      example: {
        format: example,
        code: exampleCode || null,
        note: retired ? item.lifecycle : item.exampleNote,
      },
    }),
  };
}
