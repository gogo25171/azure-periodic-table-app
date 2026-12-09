/* src/lib/pricing.ts
 *
 * Server-side reads of the providers' official pricing APIs, behind an
 * in-memory cache so a resource sheet opened by many visitors triggers at most
 * one upstream request per catalogue (or per resource for Azure), region and
 * currency per TTL. One source per provider, in src/lib/price-sources/:
 *
 *   azure     Retail Prices API              public, no key
 *   ovh       public order catalog           public, no key
 *   aws       Price List Bulk API (CSV)      public, no key, size-capped
 *   google    Cloud Billing Catalog API      GOOGLE_CLOUD_PRICING_API_KEY
 *   scaleway  public product catalog         public, no key
 *
 * Any failure (offline, timeout, unexpected answer) is reported to the route
 * as `upstream-error`: prices enrich a sheet, they never break it.
 *
 * The sources only depend on each other (src/lib/price-sources/shared.ts):
 * this file is the site side, the mappings, the request checks and the price
 * sheet cache. When prices move to the planned price database service (its
 * importers reusing the sources), this cache becomes a reader of that
 * database and the sources leave the request path.
 */

import {
  MAX_PRICE_ROWS,
  PRICE_SOURCES,
  isPriceCurrency,
  priceProviderOf,
  priceQueryFor,
  startingAt,
  type BaseMeters,
  type PriceError,
  type PriceSheet,
} from '@/lib/price-catalog';
import { AWS_PRICE_QUERIES } from '@/lib/price-mappings/aws';
import type { AzurePriceQuery } from '@/lib/price-sources/azure';
import type { AwsPriceQuery } from '@/lib/price-sources/aws';
import type { GooglePriceQuery } from '@/lib/price-sources/google';
import type { OvhPriceQuery } from '@/lib/price-sources/ovh';
import type { ScalewayPriceQuery } from '@/lib/price-sources/scaleway';
import { TtlCache } from '@/lib/ttl-cache';
import { logger } from '@/lib/logger';
import { loadAzurePrices } from '@/lib/price-sources/azure';
import { loadAwsPrices } from '@/lib/price-sources/aws';
import { loadGooglePrices } from '@/lib/price-sources/google';
import { loadOvhPrices } from '@/lib/price-sources/ovh';
import { loadScalewayPrices } from '@/lib/price-sources/scaleway';
import {
  NotConfiguredError,
  TooLargeError,
  type Dataset,
  type Env,
  type FetchLike,
  type SourceContext,
  type SourceResult,
} from '@/lib/price-sources/shared';

// The Azure helpers are part of the public surface used by the tests.
export {
  AZURE_RETAIL_PRICES_URL,
  buildAzureFilter,
  buildAzureUrl,
  fetchAzurePriceRows,
  isRetailPricesUrl,
  normalizeAzureItems,
} from '@/lib/price-sources/azure';
export { startingAt } from '@/lib/price-catalog';

const DEFAULT_TTL_SECONDS = 24 * 60 * 60;

/** Ids are unique across providers, so the resource id alone selects the source. */
export type PriceRequest = {
  resourceId: string;
  region?: string | null;
  currency?: string | null;
};

export type PriceResult =
  | { status: 200; body: PriceSheet }
  | { status: 400 | 404 | 502; body: { error: PriceError } };

export type PricingOptions = {
  fetchImpl?: FetchLike;
  /** Cache of the finished price sheets. */
  cache?: TtlCache<PriceSheet>;
  /** Cache of whole catalogues (OVHcloud, Scaleway, AWS offer files, Google SKUs). */
  datasets?: TtlCache<Dataset<unknown>>;
  env?: Env;
  now?: () => Date;
};

/** Live prices are on unless PRICING_ENABLED is explicitly false. */
export function pricingEnabled(env: Env = process.env): boolean {
  const value = env.PRICING_ENABLED?.trim().toLowerCase();
  return !value || !['false', '0', 'no', 'off'].includes(value);
}

/** Cache lifetime in milliseconds, from PRICING_CACHE_TTL_SECONDS (default one day). */
export function cacheTtlMs(env: Env = process.env): number {
  const raw = env.PRICING_CACHE_TTL_SECONDS?.trim();
  const seconds = raw ? Number(raw) : DEFAULT_TTL_SECONDS;
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : DEFAULT_TTL_SECONDS * 1000;
}

const sharedSheets = new TtlCache<PriceSheet>({ maxEntries: 500 });
const sharedDatasets = new TtlCache<Dataset<unknown>>({ maxEntries: 100 });

/**
 * Every AWS mapping reading the same offer file: the source keeps, once per
 * offer and region, the rows all of them need.
 */
export function awsOfferQueries(query: AwsPriceQuery): AwsPriceQuery[] {
  return Object.values(AWS_PRICE_QUERIES).filter((candidate) => candidate.offer === query.offer);
}

/** Reads the prices of one mapping from the source of its provider. */
function loadRows(
  provider: string,
  query: unknown,
  region: string,
  currency: string,
  context: SourceContext
): Promise<SourceResult> {
  switch (provider) {
    case 'azure':
      return loadAzurePrices(query as AzurePriceQuery, region, currency, context);
    case 'aws': {
      const aws = query as AwsPriceQuery;
      return loadAwsPrices(aws, region, context, awsOfferQueries(aws));
    }
    case 'google':
      return loadGooglePrices(query as GooglePriceQuery, region, currency, context);
    case 'ovh':
      return loadOvhPrices(query as OvhPriceQuery, region, currency, context);
    case 'scaleway':
      return loadScalewayPrices(query as ScalewayPriceQuery, region, context);
    default:
      return Promise.reject(new Error(`no price source for ${provider}`));
  }
}

/** Resolves one /api/pricing/[id] request to a status and a JSON body. */
export async function resolvePriceRequest(
  request: PriceRequest,
  options: PricingOptions = {}
): Promise<PriceResult> {
  const env = options.env ?? process.env;
  if (!pricingEnabled(env)) return { status: 404, body: { error: 'disabled' } };

  const provider = priceProviderOf(request.resourceId);
  const query = provider ? priceQueryFor(provider, request.resourceId) : undefined;
  const source = provider ? PRICE_SOURCES[provider] : undefined;
  if (!provider || !query || !source) return { status: 404, body: { error: 'no-mapping' } };

  // Both values end up in the cache keys and the upstream URLs: only known
  // ones are accepted, so a visitor cannot grow the caches or alter a query.
  const region = request.region || source.defaultRegion;
  if (!Object.prototype.hasOwnProperty.call(source.regions, region)) {
    return { status: 400, body: { error: 'bad-region' } };
  }
  const currency = request.currency || source.currencies[0];
  if (!isPriceCurrency(currency, provider)) return { status: 400, body: { error: 'bad-currency' } };

  const ttlMs = cacheTtlMs(env);
  const context: SourceContext = {
    fetchImpl: options.fetchImpl ?? fetch,
    env,
    datasets: options.datasets ?? sharedDatasets,
    ttlMs,
    now: options.now ?? (() => new Date()),
  };
  const cache = options.cache ?? sharedSheets;
  const key = `${provider}|${request.resourceId}|${region}|${currency}`;

  try {
    const sheet = await cache.getOrLoad(
      key,
      async () => {
        const { rows, fetchedAt } = await loadRows(provider, query, region, currency, context);
        logger.info('pricing', `${key}: ${rows.length} price(s) read from the ${source.name}`);
        const baseMeters = (query as { startingAt?: BaseMeters }).startingAt;
        return {
          provider,
          resourceId: request.resourceId,
          region,
          currency,
          rows: rows.slice(0, MAX_PRICE_ROWS),
          totalRows: rows.length,
          startingAt: startingAt(rows, baseMeters),
          fetchedAt,
          calculatorUrl: source.calculatorUrl,
          source: source.name,
        };
      },
      ttlMs
    );
    return { status: 200, body: sheet };
  } catch (error) {
    if (error instanceof NotConfiguredError) {
      logger.info('pricing', `${key}: ${error.message}`);
      return { status: 404, body: { error: 'not-configured' } };
    }
    if (error instanceof TooLargeError) {
      logger.info('pricing', `${key}: ${error.message}`);
      return { status: 502, body: { error: 'too-large' } };
    }
    logger.warn('pricing', `${key}: the prices could not be read`, error);
    return { status: 502, body: { error: 'upstream-error' } };
  }
}
