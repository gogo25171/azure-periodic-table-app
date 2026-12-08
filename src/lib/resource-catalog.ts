/* src/lib/resource-catalog.ts
 *
 * Every provider dataset in one place, for the server code that works across
 * them: the resource routes, their static params and the sitemap. Ids are
 * globally unique (`yarn validate:data` enforces it), so a lookup by id needs
 * no provider. Not for client components: it pulls in every dataset.
 */

import * as azureData from '@/app/data/azure';
import * as awsData from '@/app/data/aws';
import * as googleData from '@/app/data/google';
import * as ovhData from '@/app/data/ovh';
import * as scalewayData from '@/app/data/scaleway';
import type { Item } from '@/app/data/azure';
import type { CloudProvider } from '@/contexts/CloudProviderContext';

export const PROVIDER_DATASETS: { id: CloudProvider; columns: { items: Item[] }[] }[] = [
  { id: 'azure', columns: azureData.columns },
  { id: 'aws', columns: awsData.columns },
  { id: 'google', columns: googleData.columns },
  { id: 'ovh', columns: ovhData.columns },
  { id: 'scaleway', columns: scalewayData.columns },
];

export type CatalogEntry = { provider: CloudProvider; item: Item };

/** Every resource of every provider, in dataset order. */
export function allResources(): CatalogEntry[] {
  return PROVIDER_DATASETS.flatMap(({ id, columns }) =>
    columns.flatMap((column) => column.items.map((item) => ({ provider: id, item })))
  );
}

export function findResource(id: string): CatalogEntry | undefined {
  for (const { id: provider, columns } of PROVIDER_DATASETS) {
    for (const column of columns) {
      const item = column.items.find((candidate) => candidate.id === id);
      if (item) return { provider, item };
    }
  }
  return undefined;
}
