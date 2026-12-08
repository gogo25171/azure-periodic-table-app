/* src/lib/price-catalog.ts
 *
 * What the price card of a resource sheet can ask for, shared by the server
 * (src/lib/pricing.ts, /api/pricing/[id]) and the client component
 * (src/components/price-section.tsx). It holds no server-only code.
 *
 * The only hand-written part of the feature is the mapping of each catalogue
 * resource to the provider's pricing API, one file per provider in
 * src/lib/price-mappings/. A resource is listed only when the mapping is
 * reliable, i.e. the returned prices really are what that resource bills;
 * every other resource keeps showing the link to the provider's pricing page.
 * `yarn validate:data` reports the resources that have no mapping (info) and
 * the mapping keys that match no resource (error).
 */

import { AZURE_PRICE_QUERIES, AZURE_REGIONS, DEFAULT_AZURE_REGION } from '@/lib/price-mappings/azure';
import { AWS_PRICE_QUERIES, AWS_REGIONS, DEFAULT_AWS_REGION } from '@/lib/price-mappings/aws';
import {
  GOOGLE_PRICE_QUERIES,
  GOOGLE_REGIONS,
  DEFAULT_GOOGLE_REGION,
} from '@/lib/price-mappings/google';
import { OVH_PRICE_QUERIES, OVH_REGIONS, DEFAULT_OVH_REGION } from '@/lib/price-mappings/ovh';
import {
  SCALEWAY_PRICE_QUERIES,
  SCALEWAY_REGIONS,
  DEFAULT_SCALEWAY_REGION,
} from '@/lib/price-mappings/scaleway';

export {
  AZURE_PRICE_QUERIES,
  AZURE_REGIONS,
  DEFAULT_AZURE_REGION,
  AZURE_CALCULATOR_URL,
  type AzurePriceQuery,
} from '@/lib/price-mappings/azure';

/** One price of the provider's public catalogue. */
export type PriceRow = {
  product: string;
  sku: string;
  meter: string;
  /** Billing unit, e.g. "1 Hour", "1/Month", "10K", "1 GB/Month". */
  unit: string;
  /** Price of one unit, in the sheet currency. */
  price: number;
  /** The price applies from this usage onwards (tiered meters); 0 otherwise. */
  tierMinimumUnits: number;
  /**
   * Stable technical id of the price when the provider has one (AWS usage
   * type without its region prefix, OVHcloud plan code, Scaleway SKU, Google
   * SKU id). Base meters can name it instead of the meter label.
   */
  code?: string;
};

/**
 * Prices that bill running the resource itself, from which the "from X /
 * month" headline is computed: 'all' when every hourly, daily or monthly row
 * qualifies (VM sizes), or a list matched against the meter label or the code
 * (a trailing `*` matches a prefix). Without it the sheet shows the table
 * only: the cheapest meter of a service is often an add-on and would mislead.
 */
export type BaseMeters = 'all' | string[];

export type StartingAt = {
  monthly: number;
  row: PriceRow;
  /**
   * True when the monthly amount is derived from an hourly or daily price
   * (730 hours, 30 days a month), false when the price is already monthly.
   */
  estimated: boolean;
};

/** What /api/pricing/[id] answers when the prices could be read. */
export type PriceSheet = {
  provider: string;
  resourceId: string;
  region: string;
  currency: string;
  /** Rows sorted by product, SKU, meter and tier, at most MAX_PRICE_ROWS. */
  rows: PriceRow[];
  /** Number of rows before the MAX_PRICE_ROWS cut. */
  totalRows: number;
  /** Cheapest base meter billed per hour, day or month, as a monthly amount. */
  startingAt?: StartingAt;
  /** When the server read the prices from the API (ISO date). */
  fetchedAt: string;
  /** Official calculator to go further. */
  calculatorUrl: string;
  /** Name of the official API the prices come from. */
  source: string;
};

/** Error codes of /api/pricing/[id]. */
export type PriceError =
  | 'disabled'
  | 'no-mapping'
  | 'bad-region'
  | 'bad-currency'
  | 'not-configured'
  | 'too-large'
  | 'upstream-error';

export const MAX_PRICE_ROWS = 300;

/** Hours in a month, as used by the Azure and AWS calculators. */
export const HOURS_PER_MONTH = 730;

const PERIODS: Record<string, number> = {
  hour: HOURS_PER_MONTH,
  hours: HOURS_PER_MONTH,
  hr: HOURS_PER_MONTH,
  hrs: HOURS_PER_MONTH,
  hourly: HOURS_PER_MONTH,
  day: 30,
  days: 30,
  month: 1,
  months: 1,
  mo: 1,
};

/**
 * Factor turning the price of one unit into a monthly amount, or undefined for
 * usage-based units (per GB, per 10K operations...) that have no monthly
 * meaning without a usage estimate.
 */
export function monthlyFactor(unit: string): number | undefined {
  const match = /^\s*(\d+(?:\.\d+)?)?\s*\/?\s*([a-z]+)\s*$/i.exec(unit);
  if (!match) return undefined;
  const perMonth = PERIODS[match[2].toLowerCase()];
  if (perMonth === undefined) return undefined;
  const quantity = match[1] ? Number(match[1]) : 1;
  if (!quantity) return undefined;
  return perMonth / quantity;
}

/** True when the row is one of the base meters. */
export function isBaseMeter(row: PriceRow, baseMeters: BaseMeters): boolean {
  if (baseMeters === 'all') return true;
  return baseMeters.some((name) => {
    const candidates = [row.meter, row.code ?? ''];
    if (name.endsWith('*')) {
      const start = name.slice(0, -1);
      return candidates.some((value) => value.startsWith(start));
    }
    return candidates.includes(name);
  });
}

/**
 * Cheapest non-free base meter billed per hour, day or month, as a monthly
 * amount (none declared: no headline).
 */
export function startingAt(rows: PriceRow[], baseMeters?: BaseMeters): StartingAt | undefined {
  if (!baseMeters) return undefined;
  let best: StartingAt | undefined;
  for (const row of rows) {
    if (!isBaseMeter(row, baseMeters)) continue;
    const factor = monthlyFactor(row.unit);
    if (factor === undefined || row.price <= 0) continue;
    const monthly = row.price * factor;
    if (!best || monthly < best.monthly) best = { monthly, row, estimated: factor !== 1 };
  }
  return best;
}

/** Sorts rows by product, SKU, meter, tier, then price. */
export function sortRows(rows: PriceRow[]): PriceRow[] {
  return rows.sort(
    (a, b) =>
      a.product.localeCompare(b.product) ||
      a.sku.localeCompare(b.sku, undefined, { numeric: true }) ||
      a.meter.localeCompare(b.meter, undefined, { numeric: true }) ||
      a.tierMinimumUnits - b.tierMinimumUnits ||
      a.price - b.price
  );
}

/** Drops the rows that repeat another one exactly. */
export function uniqueRows(rows: PriceRow[]): PriceRow[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = [row.product, row.sku, row.meter, row.unit, row.tierMinimumUnits, row.price].join(
      '|'
    );
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------

export type PriceSource = {
  /** Name of the official API, shown under the table. */
  name: string;
  /** Region picker: API value → display name. */
  regions: Record<string, string>;
  defaultRegion: string;
  /** Currencies the API can answer in; the first one is the default. */
  currencies: readonly string[];
  calculatorUrl: string;
};

/** Every source, in the order of the TODO: Azure, OVHcloud, AWS, Google Cloud, Scaleway. */
export const PRICE_SOURCES: Record<string, PriceSource> = {
  azure: {
    name: 'Azure Retail Prices API',
    regions: AZURE_REGIONS,
    defaultRegion: DEFAULT_AZURE_REGION,
    currencies: ['USD', 'EUR', 'GBP', 'CHF', 'CAD', 'AUD', 'JPY'],
    calculatorUrl: 'https://azure.microsoft.com/pricing/calculator/',
  },
  ovh: {
    name: 'OVHcloud public order catalog',
    regions: OVH_REGIONS,
    defaultRegion: DEFAULT_OVH_REGION,
    // The catalog answers in the currency of the OVHcloud subsidiary: FR for
    // EUR, GB for GBP (src/lib/price-sources/ovh.ts).
    currencies: ['EUR', 'GBP'],
    calculatorUrl: 'https://www.ovhcloud.com/en/public-cloud/prices/',
  },
  aws: {
    name: 'AWS Price List Bulk API',
    regions: AWS_REGIONS,
    defaultRegion: DEFAULT_AWS_REGION,
    // The public price list is published in US dollars only.
    currencies: ['USD'],
    calculatorUrl: 'https://calculator.aws/',
  },
  google: {
    name: 'Google Cloud Billing Catalog API',
    regions: GOOGLE_REGIONS,
    defaultRegion: DEFAULT_GOOGLE_REGION,
    currencies: ['USD', 'EUR', 'GBP', 'CHF', 'CAD', 'AUD', 'JPY'],
    calculatorUrl: 'https://cloud.google.com/products/calculator',
  },
  scaleway: {
    name: 'Scaleway product catalog API',
    regions: SCALEWAY_REGIONS,
    defaultRegion: DEFAULT_SCALEWAY_REGION,
    // Scaleway publishes its prices in euros only.
    currencies: ['EUR'],
    calculatorUrl: 'https://www.scaleway.com/en/pricing/',
  },
};

/** Price mappings by provider, keyed by catalogue resource id. */
export const PRICE_QUERIES: Record<string, Record<string, unknown>> = {
  azure: AZURE_PRICE_QUERIES,
  ovh: OVH_PRICE_QUERIES,
  aws: AWS_PRICE_QUERIES,
  google: GOOGLE_PRICE_QUERIES,
  scaleway: SCALEWAY_PRICE_QUERIES,
};

/**
 * Resources that cost nothing by themselves: you pay for what runs in them or
 * goes through them (traffic, logs, attached services). The card says so
 * instead of looking for a price. Listed only when the provider documents the
 * resource as free.
 */
export const FREE_RESOURCES: Record<string, string[]> = {
  azure: [
    'management-group',
    'resource-group',
    'policy-definition',
    'policy-initiative',
    'virtual-network',
    'subnet',
    'network-security-group',
    'route-table',
    'availability-set',
    'managed-identity',
  ],
  ovh: ['ovh-ssh-key', 'ovh-private-network', 'ovh-private-subnet', 'ovh-vrack-attachment', 'ovh-s3-credential'],
  aws: [
    'aws-vpc',
    'aws-subnet',
    'aws-security-group',
    'aws-iam-role',
    'aws-organizations-unit',
    'aws-ecs-cluster',
    'aws-ecs-task-definition',
    'aws-serverless-application-stack',
  ],
  google: ['gcp-vpc', 'gcp-subnet', 'gcp-firewall-rule', 'gcp-iam-member', 'gcp-service-account'],
  scaleway: ['scaleway-security-group', 'scaleway-iam-application', 'scaleway-iam-policy'],
};

const has = (record: Record<string, unknown> | undefined, key: string) =>
  !!record && Object.prototype.hasOwnProperty.call(record, key);

/** The price mapping of a resource, if any. */
export function priceQueryFor(provider: string, resourceId: string): unknown {
  const queries = PRICE_QUERIES[provider];
  return has(queries, resourceId) ? queries[resourceId] : undefined;
}

/** Provider owning a mapped resource id (ids are unique across providers). */
export function priceProviderOf(resourceId: string): string | undefined {
  return Object.keys(PRICE_QUERIES).find((provider) => has(PRICE_QUERIES[provider], resourceId));
}

/**
 * What the price card can show for a resource: live list prices, a "free"
 * notice, or only the link to the pricing page.
 */
export function priceSupport(provider: string, resourceId: string): 'live' | 'free' | 'none' {
  if (priceQueryFor(provider, resourceId) !== undefined) return 'live';
  if (FREE_RESOURCES[provider]?.includes(resourceId)) return 'free';
  return 'none';
}

/** True when /api/pricing/[id] can answer for this resource. */
export function hasPriceSource(provider: string, resourceId: string): boolean {
  return priceSupport(provider, resourceId) === 'live';
}

/** Resource ids with a price mapping or a free notice, per provider (used by the data audit). */
export const PRICE_MAPPED_IDS: Record<string, string[]> = Object.fromEntries(
  Object.keys(PRICE_SOURCES).map((provider) => [
    provider,
    [...Object.keys(PRICE_QUERIES[provider] ?? {}), ...(FREE_RESOURCES[provider] ?? [])],
  ])
);

/** Every currency some source supports. */
export const PRICE_CURRENCIES = Array.from(
  new Set(Object.values(PRICE_SOURCES).flatMap((source) => source.currencies))
);

export function isPriceCurrency(value: unknown, provider = 'azure'): value is string {
  return typeof value === 'string' && !!PRICE_SOURCES[provider]?.currencies.includes(value);
}
