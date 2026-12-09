/* src/lib/price-sources/azure.ts
 *
 * Azure Retail Prices API (https://prices.azure.com/api/retail/prices): public,
 * no key, filtered server-side with OData by service, product, SKU and region.
 * Each resource is one filtered query, so nothing is cached here besides the
 * price sheet the caller keeps (src/lib/pricing.ts on the site).
 */

import {
  TIMEOUT_MS,
  sortRows,
  text,
  uniqueRows,
  type FetchLike,
  type PriceRow,
  type SourceContext,
  type SourceResult,
} from './shared';

/**
 * How to query the Azure Retail Prices API for one resource. The source always
 * adds `priceType eq 'Consumption'` (pay-as-you-go, no reservation or savings
 * plan) and the region.
 */
export type AzurePriceQuery = {
  /** Exact `serviceName` of the API. */
  serviceName: string;
  /** Only these products (exact `productName`). */
  productNames?: string[];
  /** Only the products whose name contains this text. */
  productNameContains?: string;
  /** Drops the products whose name contains one of these words. */
  excludeProducts?: string[];
  /** Only these `armSkuName` values (VM sizes). */
  armSkuNames?: string[];
  /** Drops the meters or SKUs whose name contains one of these words. */
  excludeMeters?: string[];
  /** The service is not priced per region: its rows use armRegionName 'Global'. */
  global?: boolean;
};

export const AZURE_RETAIL_PRICES_URL = 'https://prices.azure.com/api/retail/prices';

/** The API answers up to 1000 rows per page: three pages cover every mapping. */
const MAX_PAGES = 3;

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

/**
 * Turns the raw API items into sorted, de-duplicated rows, applying the
 * exclusions the API filter cannot express.
 */
export function normalizeAzureItems(items: AzureRetailItem[], query: AzurePriceQuery): PriceRow[] {
  const excludedProducts = query.excludeProducts ?? [];
  const excludedMeters = query.excludeMeters ?? [];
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
    rows.push(row);
  }

  return sortRows(uniqueRows(rows));
}

/**
 * Only links back to the same API are followed (the API writes them with an
 * explicit :443): an unexpected answer must not steer the server elsewhere.
 */
export function isRetailPricesUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      url.hostname === 'prices.azure.com' &&
      (url.port === '' || url.port === '443') &&
      url.pathname === '/api/retail/prices'
    );
  } catch {
    return false;
  }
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
      // Cached in memory by the caller: the Next data cache would only duplicate it.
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
    url = isRetailPricesUrl(body.NextPageLink) ? body.NextPageLink : null;
  }

  return normalizeAzureItems(items, query);
}

export async function loadAzurePrices(
  query: AzurePriceQuery,
  region: string,
  currency: string,
  context: SourceContext
): Promise<SourceResult> {
  const rows = await fetchAzurePriceRows(query, region, currency, context.fetchImpl);
  return { rows, fetchedAt: context.now().toISOString() };
}
