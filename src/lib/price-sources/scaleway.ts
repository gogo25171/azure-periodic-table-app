/* src/lib/price-sources/scaleway.ts
 *
 * Scaleway public product catalog: one paginated list of every product (about
 * 6,000, a few MB) with its retail price in euros, its locality (zone, region
 * or global) and its unit. Read once per cache lifetime, then filtered per
 * resource with a ScalewayPriceQuery (src/lib/price-mappings/scaleway.ts on
 * the site).
 */

import {
  cachedDataset,
  fetchJson,
  includesAny,
  moneyValue,
  sortRows,
  text,
  uniqueRows,
  type PriceRow,
  type SourceContext,
  type SourceResult,
} from './shared';

/** How to pick the products of one resource. */
export type ScalewayPriceQuery = {
  /** Exact `product_category` values. */
  categories: string[];
  /** Only the products whose SKU path starts with one of these. */
  codePrefixes?: string[];
  /** Only the products whose name contains one of these words (case-insensitive). */
  productIncludes?: string[];
  /** Drops the products whose name contains one of these words (case-insensitive). */
  excludeProducts?: string[];
};

export const SCALEWAY_CATALOG_URL =
  'https://api.scaleway.com/product-catalog/v2alpha1/public-catalog/products';

const PAGE_SIZE = 1000;
/** 6,000 products today: room to grow, but a bound on a misbehaving API. */
const MAX_PAGES = 15;

/** No longer sold: kept in the catalogue for the invoices of existing users. */
const UNSOLD = ['retired', 'end_of_life'];

/** One product, reduced to what the price card uses. */
export type ScalewayProduct = {
  category: string;
  product: string;
  /** Description without the locality and the price written in it. */
  label: string;
  /** Region (fr-par), or 'global'. */
  region: string;
  price: number;
  unit: string;
  /** SKU path without its locality. */
  code: string;
  /** "2 vCPU, 4 GiB" for servers. */
  hardware: string;
};

const UNIT_LABELS: Record<string, string> = {
  hour: 'Hour',
  day: 'Day',
  month: 'Month',
  year: 'Year',
  minute: 'Minute',
  second: 'Second',
  gigabyte: 'GB',
  gigabyte_day: 'GB-day',
  vcpu_s: 'vCPU-second',
  gb_s: 'GB-second',
};

function unitLabel(unit: unknown): string {
  if (!unit || typeof unit !== 'object') return '';
  const { unit: name, size } = unit as { unit?: unknown; size?: unknown };
  const label = UNIT_LABELS[text(name)] ?? text(name);
  if (!label) return '';
  const quantity = typeof size === 'number' && size > 0 ? size : 1;
  return `${quantity} ${label}`;
}

function regionOf(locality: unknown): string {
  if (!locality || typeof locality !== 'object') return '';
  const { zone, region, global, datacenter } = locality as Record<string, unknown>;
  if (typeof region === 'string') return region;
  if (typeof zone === 'string') return zone.replace(/-\d+$/, '');
  if (typeof datacenter === 'string') return datacenter.replace(/-dc\d+$/i, '');
  if (global !== undefined) return 'global';
  return '';
}

function hardwareOf(properties: unknown): string {
  const hardware = (properties as { hardware?: Record<string, any> } | undefined)?.hardware;
  if (!hardware) return '';
  const cpus = hardware.cpu?.virtual?.count ?? hardware.cpu?.threads;
  const ram = text(hardware.ram?.description);
  return [typeof cpus === 'number' ? `${cpus} vCPU` : '', ram].filter(Boolean).join(', ');
}

/** Turns the raw API products into the slim catalogue kept in memory. */
export function normalizeScalewayProducts(items: unknown[]): ScalewayProduct[] {
  const products: ScalewayProduct[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, any>;
    if (UNSOLD.includes(text(item.status))) continue;
    const price = moneyValue(item.price?.retail_price);
    if (!Number.isFinite(price) || price < 0) continue;
    const region = regionOf(item.locality);
    const label = text(item.description)
      .replace(/\s*\([^)]*\)\s*$/, '')
      .replace(/\s+-\s+(global|[a-z]{2}-[a-z]{3}(-\d+)?)$/i, '')
      .trim();
    products.push({
      category: text(item.product_category),
      product: text(item.product),
      label: label || text(item.product),
      region,
      price,
      unit: unitLabel(item.unit_of_measure),
      code: text(item.sku).replace(/\/[^/]*(par|ams|waw|global)[^/]*$/i, ''),
      hardware: hardwareOf(item.properties),
    });
  }
  return products;
}

/** Reads every page of the catalogue (bounded by MAX_PAGES). */
export async function fetchScalewayCatalog(context: SourceContext): Promise<ScalewayProduct[]> {
  const items: unknown[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const url = `${SCALEWAY_CATALOG_URL}?page_size=${PAGE_SIZE}&page=${page}`;
    const body = (await fetchJson(context, url, 'the Scaleway product catalog')) as {
      products?: unknown;
      total_count?: unknown;
    };
    if (!Array.isArray(body?.products)) {
      throw new Error('the Scaleway product catalog answer has no products array');
    }
    items.push(...body.products);
    const total = typeof body.total_count === 'number' ? body.total_count : 0;
    // A short page is the last one; total_count, when given, ends it sooner.
    if (body.products.length < PAGE_SIZE || (total > 0 && items.length >= total)) break;
  }
  return normalizeScalewayProducts(items);
}

/** The rows of one resource in one region. */
export function scalewayRows(
  catalog: ScalewayProduct[],
  query: ScalewayPriceQuery,
  region: string
): PriceRow[] {
  const rows: PriceRow[] = [];
  for (const product of catalog) {
    if (!query.categories.includes(product.category)) continue;
    if (product.region !== region && product.region !== 'global') continue;
    if (query.codePrefixes && !query.codePrefixes.some((p) => product.code.startsWith(p))) continue;
    if (query.productIncludes && !includesAny(product.product, query.productIncludes)) continue;
    if (includesAny(product.product, query.excludeProducts)) continue;
    rows.push({
      product: product.product,
      sku: product.hardware,
      meter: product.label,
      unit: product.unit,
      price: product.price,
      tierMinimumUnits: 0,
      code: product.code,
    });
  }
  return sortRows(uniqueRows(rows));
}

export async function loadScalewayPrices(
  query: ScalewayPriceQuery,
  region: string,
  context: SourceContext
): Promise<SourceResult> {
  const catalog = await cachedDataset(context, 'scaleway|catalog', () =>
    fetchScalewayCatalog(context)
  );
  return { rows: scalewayRows(catalog.value, query, region), fetchedAt: catalog.fetchedAt };
}
