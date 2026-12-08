/* src/lib/price-mappings/ovh.ts
 *
 * OVHcloud resources → public order catalog of Public Cloud
 * (https://api.ovh.com/1.0/order/catalog/public/cloud?ovhSubsidiary=FR,
 * public, no key). The catalogue lists every Public Cloud plan with its plan
 * code and price; src/lib/price-sources/ovh.ts reads it once per cache
 * lifetime and the filters below pick the plans of each resource.
 */

import type { BaseMeters } from '@/lib/price-catalog';

export type OvhPriceQuery = {
  /** Plan codes starting with one of these. */
  planPrefixes: string[];
  /** Drops the plan codes containing one of these. */
  excludePlans?: string[];
  /**
   * Quantity the price applies to besides time, e.g. 'GB' for storage billed
   * per GB and per hour: the unit then reads "1 GB/Hour".
   */
  per?: string;
  startingAt?: BaseMeters;
};

/** General purpose, compute, memory and discovery ranges (GPU sizes have their own page). */
const instances: OvhPriceQuery = {
  planPrefixes: ['d2-', 'b3-', 'c3-', 'r3-'],
  startingAt: 'all',
};

/** Catalogue id (src/app/data/ovh.ts) → plan code filter. */
export const OVH_PRICE_QUERIES: Record<string, OvhPriceQuery> = {
  'ovh-public-cloud-instance': instances,
  'ovh-kube-node-pool': instances,
  // The free control plane is the usual choice: no "from" amount that would hide it.
  'ovh-managed-kubernetes': { planPrefixes: ['mks.'] },
  'ovh-rancher-service': { planPrefixes: ['rancher.'], startingAt: 'all' },
  'ovh-container-registry': { planPrefixes: ['registry.'], startingAt: 'all' },
  'ovh-block-volume': { planPrefixes: ['volume.classic', 'volume.high-speed'], per: 'GB' },
  'ovh-object-storage': {
    planPrefixes: ['storage-standard', 'storage-high-perf', 'archive.', 'coldarchive.archive.'],
    per: 'GB',
  },
  'ovh-workflow-backup': { planPrefixes: ['snapshot.'], per: 'GB' },
  // PostgreSQL and MySQL plans; a plan bills compute, storage and backups
  // separately, so there is no single "from" amount.
  'ovh-managed-database': {
    planPrefixes: [
      'databases.postgresql-essential-',
      'databases.postgresql-business-',
      'databases.postgresql-discovery-',
      'databases.postgresql-production-',
      'databases.mysql-essential-',
      'databases.mysql-business-',
      'databases.mysql-discovery-',
      'databases.mysql-production-',
    ],
  },
  'ovh-gateway': { planPrefixes: ['gateway.'], startingAt: 'all' },
};

/** Plan code variants: 1-AZ regions have no suffix, 3-AZ regions end with .3AZ. */
export const OVH_REGIONS: Record<string, string> = {
  standard: '1-AZ regions (Gravelines, Strasbourg, Roubaix, Beauharnois, Frankfurt, London, Warsaw...)',
  '3az': '3-AZ regions (Paris, Milan)',
};

export const DEFAULT_OVH_REGION = 'standard';
