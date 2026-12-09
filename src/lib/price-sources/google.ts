/* src/lib/price-sources/google.ts
 *
 * Google Cloud Billing Catalog API (https://cloudbilling.googleapis.com/v1).
 * It needs an API key: create one in a Google Cloud project with the Cloud
 * Billing API enabled, restrict it to that API, and set it in
 * GOOGLE_CLOUD_PRICING_API_KEY on the server. The key is sent in the
 * X-Goog-Api-Key header, never in a URL that could end up in a log.
 *
 * The list of services (display name → id) and the SKUs of each service, per
 * currency, are read once per cache lifetime, then filtered per resource with
 * a GooglePriceQuery (src/lib/price-mappings/google.ts on the site).
 */

import {
  NotConfiguredError,
  cachedDataset,
  fetchJson,
  includesAny,
  moneyValue,
  sortRows,
  text,
  uniqueRows,
  type Env,
  type PriceRow,
  type SourceContext,
  type SourceResult,
} from './shared';

/** How to pick the SKUs of one resource. */
export type GooglePriceQuery = {
  /** Service display names; the SKUs of every one that exists are read. */
  services: string[];
  /** Only the SKUs whose description contains one of these (case-insensitive). */
  descriptionIncludes?: string[];
  /** Drops the SKUs whose description contains one of these (case-insensitive). */
  excludeDescriptions?: string[];
};

export const GOOGLE_BILLING_URL = 'https://cloudbilling.googleapis.com/v1';

const PAGE_SIZE = 5000;
/** Compute Engine is the largest service, with tens of thousands of SKUs. */
const MAX_PAGES = 20;

/** One SKU, reduced to what the price card uses. */
export type GoogleSku = {
  skuId: string;
  description: string;
  group: string;
  usageType: string;
  regions: string[];
  unit: string;
  tiers: { start: number; price: number }[];
};

export function googleApiKey(env: Env): string | undefined {
  return env.GOOGLE_CLOUD_PRICING_API_KEY?.trim() || undefined;
}

const UNITS: Record<string, string> = { h: '1 Hour', d: '1 Day', mo: '1 Month' };

/** Turns the raw API SKUs into the slim list kept in memory. */
export function normalizeGoogleSkus(items: unknown[]): GoogleSku[] {
  const skus: GoogleSku[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const sku = raw as Record<string, any>;
    // The first pricing info is the current price.
    const expression = Array.isArray(sku.pricingInfo) ? sku.pricingInfo[0]?.pricingExpression : null;
    if (!expression || !Array.isArray(expression.tieredRates)) continue;
    const tiers = expression.tieredRates
      .map((rate: Record<string, unknown>) => ({
        start: Number(rate.startUsageAmount ?? 0) || 0,
        price: moneyValue(rate.unitPrice),
      }))
      .filter((tier: { price: number }) => Number.isFinite(tier.price) && tier.price >= 0);
    if (!tiers.length) continue;
    const usageUnit = text(expression.usageUnit);
    skus.push({
      skuId: text(sku.skuId),
      description: text(sku.description),
      group: text(sku.category?.resourceGroup),
      usageType: text(sku.category?.usageType),
      regions: Array.isArray(sku.serviceRegions) ? sku.serviceRegions.map(text) : [],
      unit: UNITS[usageUnit] ?? `1 ${text(expression.usageUnitDescription) || usageUnit}`,
      tiers,
    });
  }
  return skus;
}

/** Reads every page of a paginated list, `key` being the array to collect. */
async function readPages(
  context: SourceContext,
  url: string,
  key: 'services' | 'skus',
  apiKey: string
): Promise<unknown[]> {
  const items: unknown[] = [];
  let pageToken = '';
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const pageUrl = pageToken ? `${url}&pageToken=${encodeURIComponent(pageToken)}` : url;
    const body = (await fetchJson(context, pageUrl, 'the Cloud Billing Catalog API', {
      'X-Goog-Api-Key': apiKey,
    })) as Record<string, unknown>;
    const list = body?.[key];
    if (list !== undefined && !Array.isArray(list)) {
      throw new Error(`the Cloud Billing Catalog API answer has no ${key} array`);
    }
    items.push(...((list as unknown[]) ?? []));
    pageToken = text(body?.nextPageToken);
    if (!pageToken) break;
  }
  return items;
}

/** Display name → service id, e.g. "Compute Engine" → "6F81-5844-456A". */
export async function fetchGoogleServices(
  context: SourceContext,
  apiKey: string
): Promise<Record<string, string>> {
  const services = await readPages(
    context,
    `${GOOGLE_BILLING_URL}/services?pageSize=${PAGE_SIZE}`,
    'services',
    apiKey
  );
  const ids: Record<string, string> = {};
  for (const raw of services) {
    const service = raw as { displayName?: unknown; serviceId?: unknown };
    const name = text(service?.displayName);
    const id = text(service?.serviceId);
    if (name && id && !ids[name]) ids[name] = id;
  }
  return ids;
}

export async function fetchGoogleSkus(
  context: SourceContext,
  apiKey: string,
  serviceId: string,
  currency: string
): Promise<GoogleSku[]> {
  const url =
    `${GOOGLE_BILLING_URL}/services/${encodeURIComponent(serviceId)}/skus` +
    `?pageSize=${PAGE_SIZE}&currencyCode=${encodeURIComponent(currency)}`;
  return normalizeGoogleSkus(await readPages(context, url, 'skus', apiKey));
}

/** The rows of one resource in one region (global SKUs included). */
export function googleRows(skus: GoogleSku[], query: GooglePriceQuery, region: string): PriceRow[] {
  const rows: PriceRow[] = [];
  for (const sku of skus) {
    // Pay-as-you-go only: no commitment, no Spot capacity.
    if (sku.usageType && sku.usageType !== 'OnDemand') continue;
    if (!sku.regions.includes(region) && !sku.regions.includes('global')) continue;
    if (query.descriptionIncludes && !includesAny(sku.description, query.descriptionIncludes)) {
      continue;
    }
    if (includesAny(sku.description, query.excludeDescriptions)) continue;
    for (const tier of sku.tiers) {
      rows.push({
        product: sku.group,
        sku: '',
        meter: sku.description,
        unit: sku.unit,
        price: tier.price,
        tierMinimumUnits: tier.start,
        code: sku.skuId,
      });
    }
  }
  return sortRows(uniqueRows(rows));
}

export async function loadGooglePrices(
  query: GooglePriceQuery,
  region: string,
  currency: string,
  context: SourceContext
): Promise<SourceResult> {
  const apiKey = googleApiKey(context.env);
  if (!apiKey) throw new NotConfiguredError('GOOGLE_CLOUD_PRICING_API_KEY is not set');

  const services = await cachedDataset(context, 'google|services', () =>
    fetchGoogleServices(context, apiKey)
  );
  const ids = query.services.map((name) => services.value[name]).filter(Boolean);
  if (!ids.length) throw new Error(`no Cloud Billing service named ${query.services.join(' or ')}`);

  const rows: PriceRow[] = [];
  let fetchedAt = services.fetchedAt;
  for (const id of ids) {
    const skus = await cachedDataset(context, `google|skus|${id}|${currency}`, () =>
      fetchGoogleSkus(context, apiKey, id, currency)
    );
    rows.push(...googleRows(skus.value, query, region));
    if (skus.fetchedAt < fetchedAt) fetchedAt = skus.fetchedAt;
  }
  return { rows: sortRows(uniqueRows(rows)), fetchedAt };
}
