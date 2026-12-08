/* src/lib/price-mappings/scaleway.ts
 *
 * Scaleway resources → public product catalog
 * (https://api.scaleway.com/product-catalog/v2alpha1/public-catalog/products,
 * public, no key, prices in euros). The whole catalogue is read once per cache
 * lifetime by src/lib/price-sources/scaleway.ts, then filtered here per
 * resource by product category and product name.
 */

import type { BaseMeters } from '@/lib/price-catalog';

export type ScalewayPriceQuery = {
  /** Exact `product_category` values. */
  categories: string[];
  /** Only the products whose SKU path starts with one of these. */
  codePrefixes?: string[];
  /** Only the products whose name contains one of these words (case-insensitive). */
  productIncludes?: string[];
  /** Drops the products whose name contains one of these words (case-insensitive). */
  excludeProducts?: string[];
  startingAt?: BaseMeters;
};

/** GPU and render sizes are listed on their own pages: keep the sheet on general purpose. */
const GPU_SIZES = ['GPU', 'H100', 'L4-', 'L40S', 'RENDER', 'B200', 'B300'];

const instances: ScalewayPriceQuery = {
  categories: ['Instance'],
  codePrefixes: ['/instance/server/'],
  excludeProducts: GPU_SIZES,
  startingAt: 'all',
};

/** Catalogue id (src/app/data/scaleway.ts) → product catalog filter. */
export const SCALEWAY_PRICE_QUERIES: Record<string, ScalewayPriceQuery> = {
  'scaleway-instance': instances,
  'scaleway-kubernetes-pool': instances,
  'scaleway-elastic-metal': {
    categories: ['Elastic Metal'],
    // Servers only: the options (private network, certification) are add-ons.
    startingAt: ['/baremetal/em-*', '/baremetal/gp-*'],
  },
  'scaleway-apple-silicon': { categories: ['Apple Silicon'], startingAt: ['Mac Mini*'] },
  'scaleway-serverless-function': { categories: ['Functions'] },
  'scaleway-serverless-job': { categories: ['Jobs'] },
  'scaleway-serverless-container': { categories: ['Serverless Containers'] },
  // The mutualized control plane is free: no "from" amount that would hide it.
  'scaleway-kubernetes-kapsule': { categories: ['Kubernetes'], productIncludes: ['Kapsule'] },
  'scaleway-container-registry': { categories: ['Container Registry'] },
  'scaleway-object-storage': { categories: ['Object Storage'] },
  'scaleway-block-volume': { categories: ['Block Storage'] },
  // A database bills a node and its management separately: no single "from" amount.
  'scaleway-managed-database': { categories: ['PostgreSQL and MySQL'] },
  'scaleway-redis-cluster': { categories: ['Redis'] },
  'scaleway-serverless-sql-database': { categories: ['Serverless SQL'] },
  'scaleway-iot-hub': { categories: ['IoT Hub'] },
  'scaleway-load-balancer': { categories: ['Loadbalancer'] },
  'scaleway-private-network': { categories: ['VPC'] },
  'scaleway-public-gateway': {
    categories: ['Public Gateway'],
    startingAt: ['/network/vpc/public-gateway/vpc-gw-*'],
  },
  'scaleway-domain-record': {
    categories: ['Domains and DNS'],
    // Domain name registrations (hundreds of TLDs) are not what a record costs.
    excludeProducts: ['Domains', 'Domain migration'],
  },
  'scaleway-secret': { categories: ['Secret Manager'] },
  'scaleway-cockpit': { categories: ['Cockpit'] },
  'scaleway-messaging-queue': { categories: ['NATS'], productIncludes: ['SQS'] },
};

export const SCALEWAY_REGIONS: Record<string, string> = {
  'fr-par': 'Paris',
  'nl-ams': 'Amsterdam',
  'pl-waw': 'Warsaw',
};

export const DEFAULT_SCALEWAY_REGION = 'fr-par';
