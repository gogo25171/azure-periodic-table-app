/* src/lib/pricing.ts
 *
 * Server-side reads of the providers' official pricing APIs, behind an
 * in-memory cache so a resource sheet opened by many visitors triggers one
 * upstream request per resource, region and currency per TTL.
 *
 * Only the Azure Retail Prices API is implemented: it is public and needs no
 * key. docs/features/pricing.md explains how the other providers plug in.
 * Any failure (offline, timeout, unexpected answer) is reported to the route
 * as `upstream-error`: prices enrich a sheet, they never break it.
 */

import {
  AZURE_CALCULATOR_URL,
  AZURE_PRICE_QUERIES,
  AZURE_REGIONS,
  DEFAULT_AZURE_REGION,
  MAX_PRICE_ROWS,
  isPriceCurrency,
  monthlyFactor,
  type AzurePriceQuery,
  type PriceRow,
  type PriceSheet,
} from '@/lib/price-catalog';
import { TtlCache } from '@/lib/ttl-cache';
import { logger } from '@/lib/logger';

export const AZURE_RETAIL_PRICES_URL = 'https://prices.azure.com/api/retail/prices';

/** The API answers up to 1000 rows per page: three pages cover every mapping. */
const MAX_PAGES = 3;
const TIMEOUT_MS = 8000;
const DEFAULT_TTL_SECONDS = 24 * 60 * 60;

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Quotes a value for an OData string literal. */
function odataString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function anyOf(field: string, values: string[]): string {
  return `(${values.map((value) => `${field} eq ${odataString(value)}`).join(' or ')})`;
}

/** Builds the `$filter` expression sent to the Retail Prices API. */
export function buildAzureFilter(query: AzurePriceQuery, region: string): string {
  const clauses = [
    `serviceName eq ${odataString(query.serviceName)}`,
    `armRegionName eq ${odataString(query.global ? 'Global' : region)}`,
    `priceType eq 'Consumption'`,
  ];
  if (query.productNames?.length) clauses.push(anyOf('productName', query.productNames));
  if (query.productNameContains) {
    clauses.push(`contains(productName, ${odataString(query.productNameContains)})`);
  }
  if (query.armSkuNames?.length) clauses.push(anyOf('armSkuName', query.armSkuNames));
  return clauses.join(' and ');
}

/** First page URL of a query. */
export function buildAzureUrl(query: AzurePriceQuery, region: string, currency: string): string {
  const params = new URLSearchParams({
    currencyCode: currency,
    $filter: buildAzureFilter(query, region),
  });
  return `${AZURE_RETAIL_PRICES_URL}?${params.toString()}`;
}

type AzureRetailItem = {
  retailPrice?: unknown;
  unitOfMeasure?: unknown;
  productName?: unknown;
  skuName?: unknown;
  meterName?: unknown;
  tierMinimumUnits?: unknown;
};

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * Turns the raw API items into sorted, de-duplicated rows, applying the
 * exclusions the API filter cannot express.
 */
export function normalizeAzureItems(items: AzureRetailItem[], query: AzurePriceQuery): PriceRow[] {
  const excludedProducts = query.excludeProducts ?? [];
  const excludedMeters = query.excludeMeters ?? [];
  const seen = new Set<string>();
  const rows: PriceRow[] = [];

  for (const item of items) {
    const price = typeof item.retailPrice === 'number' ? item.retailPrice : NaN;
    if (!Number.isFinite(price) || price < 0) continue;

    const row: PriceRow = {
      product: text(item.productName),
      sku: text(item.skuName),
      meter: text(item.meterName),
      unit: text(item.unitOfMeasure),
      price,
      tierMinimumUnits: typeof item.tierMinimumUnits === 'number' ? item.tierMinimumUnits : 0,
    };

    if (excludedProducts.some((word) => row.product.includes(word))) continue;
    if (excludedMeters.some((word) => row.meter.includes(word) || row.sku.includes(word))) {
      continue;
    }

    const key = [row.product, row.sku, row.meter, row.unit, row.tierMinimumUnits, row.price].join(
      '|'
    );
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
  }

  return rows.sort(
    (a, b) =>
      a.product.localeCompare(b.product) ||
      a.sku.localeCompare(b.sku) ||
      a.meter.localeCompare(b.meter) ||
      a.tierMinimumUnits - b.tierMinimumUnits
  );
}

/**
 * Cheapest non-free row billed per hour, day or month, as a monthly amount,
 * among the base meters of the mapping (none declared: no headline).
 */
export function startingAt(
  rows: PriceRow[],
  baseMeters: AzurePriceQuery['startingAt']
): PriceSheet['startingAt'] {
  if (!baseMeters) return undefined;
  let best: PriceSheet['startingAt'];
  for (const row of rows) {
    if (baseMeters !== 'all' && !baseMeters.includes(row.meter)) continue;
    const factor = monthlyFactor(row.unit);
    if (factor === undefined || row.price <= 0) continue;
    const monthly = row.price * factor;
    if (!best || monthly < best.monthly) best = { monthly, row };
  }
  return best;
}

/** Reads every page of a query (bounded by MAX_PAGES). */
export async function fetchAzurePriceRows(
  query: AzurePriceQuery,
  region: string,
  currency: string,
  fetchImpl: FetchLike = fetch
): Promise<PriceRow[]> {
  const items: AzureRetailItem[] = [];
  let url: string | null = buildAzureUrl(query, region, currency);

  for (let page = 0; url && page < MAX_PAGES; page += 1) {
    const response: Response = await fetchImpl(url, {
      // Cached below, in memory: the Next data cache would only duplicate it.
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`the Retail Prices API answered ${response.status}`);
    }
    const body = await response.json();
    if (!Array.isArray(body?.Items)) {
      throw new Error('the Retail Prices API answer has no Items array');
    }
    items.push(...body.Items);
    url = typeof body.NextPageLink === 'string' && body.NextPageLink ? body.NextPageLink : null;
  }

  return normalizeAzureItems(items, query);
}

// ---------------------------------------------------------------------------
// Request resolution, shared by the route and the tests
// ---------------------------------------------------------------------------

/** Ids are unique across providers, so the resource id alone selects the source. */
export type PriceRequest = {
  resourceId: string;
  region?: string | null;
  currency?: string | null;
};

export type PriceResult =
  | { status: 200; body: PriceSheet }
  | {
      status: 400 | 404 | 502;
      body: { error: 'disabled' | 'no-mapping' | 'bad-region' | 'bad-currency' | 'upstream-error' };
    };

export type PricingOptions = {
  fetchImpl?: FetchLike;
  cache?: TtlCache<PriceSheet>;
  env?: Record<string, string | undefined>;
  now?: () => Date;
};

/** Live prices are on unless PRICING_ENABLED is explicitly false. */
export function pricingEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const value = env.PRICING_ENABLED?.trim().toLowerCase();
  return !value || !['false', '0', 'no', 'off'].includes(value);
}

/** Cache lifetime in milliseconds, from PRICING_CACHE_TTL_SECONDS (default one day). */
export function cacheTtlMs(env: Record<string, string | undefined> = process.env): number {
  const raw = env.PRICING_CACHE_TTL_SECONDS?.trim();
  const seconds = raw ? Number(raw) : DEFAULT_TTL_SECONDS;
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : DEFAULT_TTL_SECONDS * 1000;
}

const sharedCache = new TtlCache<PriceSheet>({ maxEntries: 500 });

/** Resolves one /api/pricing/[id] request to a status and a JSON body. */
export async function resolvePriceRequest(
  request: PriceRequest,
  options: PricingOptions = {}
): Promise<PriceResult> {
  const env = options.env ?? process.env;
  if (!pricingEnabled(env)) return { status: 404, body: { error: 'disabled' } };

  const query = Object.prototype.hasOwnProperty.call(AZURE_PRICE_QUERIES, request.resourceId)
    ? AZURE_PRICE_QUERIES[request.resourceId]
    : undefined;
  if (!query) return { status: 404, body: { error: 'no-mapping' } };

  // Both values end up in the cache key and the upstream URL: only known ones
  // are accepted, so a visitor cannot grow the cache or alter the query.
  const region = request.region || DEFAULT_AZURE_REGION;
  if (!Object.prototype.hasOwnProperty.call(AZURE_REGIONS, region)) {
    return { status: 400, body: { error: 'bad-region' } };
  }
  const currency = request.currency || 'USD';
  if (!isPriceCurrency(currency)) return { status: 400, body: { error: 'bad-currency' } };

  const cache = options.cache ?? sharedCache;
  const now = options.now ?? (() => new Date());
  const key = `azure|${request.resourceId}|${region}|${currency}`;

  try {
    const sheet = await cache.getOrLoad(
      key,
      async () => {
        const rows = await fetchAzurePriceRows(query, region, currency, options.fetchImpl);
        logger.info('pricing', `${key}: ${rows.length} price(s) read from the Retail Prices API`);
        return {
          provider: 'azure',
          resourceId: request.resourceId,
          region,
          currency,
          rows: rows.slice(0, MAX_PRICE_ROWS),
          totalRows: rows.length,
          startingAt: startingAt(rows, query.startingAt),
          fetchedAt: now().toISOString(),
          calculatorUrl: AZURE_CALCULATOR_URL,
        };
      },
      cacheTtlMs(env)
    );
    return { status: 200, body: sheet };
  } catch (error) {
    logger.warn('pricing', `${key}: the prices could not be read`, error);
    return { status: 502, body: { error: 'upstream-error' } };
  }
}
