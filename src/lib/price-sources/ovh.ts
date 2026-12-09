/* src/lib/price-sources/ovh.ts
 *
 * OVHcloud public order catalog of Public Cloud: one JSON document (about
 * 8 MB) per subsidiary, listing every plan ("addon") with its plan code and
 * its prices in hundred-millionths of the subsidiary currency. Read once per
 * cache lifetime and currency, reduced to the consumption prices, then
 * filtered per resource with an OvhPriceQuery (src/lib/price-mappings/ovh.ts
 * on the site).
 */

import {
  cachedDataset,
  fetchJson,
  sortRows,
  text,
  uniqueRows,
  type PriceRow,
  type SourceContext,
  type SourceResult,
} from './shared';

/** How to pick the plans of one resource. */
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
};

export const OVH_CATALOG_URL = 'https://api.ovh.com/1.0/order/catalog/public/cloud';

/** The catalogue answers in the currency of the subsidiary. */
export const OVH_SUBSIDIARIES: Record<string, string> = { EUR: 'FR', GBP: 'GB' };

/** Prices are integers in 1e-8 of the currency. */
const PRICE_SCALE = 1e8;

/** One price of one plan, reduced to what the price card uses. */
export type OvhPlanPrice = {
  planCode: string;
  /** Plan code without its location suffix ("b3-8.consumption"). */
  base: string;
  /** 'standard' (no suffix), '3az', or the lowercased suffix ("lz.eu", "apac"...). */
  location: string;
  name: string;
  description: string;
  /** "Hour", "Month", "Minute", "Unit"... */
  period: string;
  price: number;
};

/** Splits a plan code into its base and its location variant. */
export function ovhLocation(planCode: string): { base: string; location: string } {
  const parts = planCode.split('.');
  // Object storage writes the variant in the name: "storage-standard-3AZ.consumption".
  const named = /^(.+)-3az$/i.exec(parts[0]);
  if (named) {
    return { base: [named[1], ...parts.slice(1)].join('.'), location: '3az' };
  }
  const billing = parts.findIndex((part) => part === 'consumption' || part === 'postpaid');
  if (billing < 0 || billing === parts.length - 1) return { base: planCode, location: 'standard' };
  return {
    base: parts.slice(0, billing + 1).join('.'),
    location: parts.slice(billing + 1).join('.').toLowerCase(),
  };
}

function periodOf(planCode: string, pricing: Record<string, unknown>): string {
  if (pricing.intervalUnit === 'month') return 'Month';
  const parts = planCode.split('.');
  const description = text(pricing.description).toLowerCase();
  if (parts.includes('month') || parts.includes('monthly') || description.includes('month')) {
    return 'Month';
  }
  if (parts.includes('minute') || description.includes('minute')) return 'Minute';
  if (parts.includes('day')) return 'Day';
  if (parts.includes('unit') || description.includes('one unit')) return 'Unit';
  return 'Hour';
}

/** "Managed Kubernetes Service - Standard (#REGION#)" → "Managed Kubernetes Service - Standard". */
function cleanName(name: string): string {
  return name
    .replace(/^(Hourly|Monthly|Per minute) usage for /i, '')
    .replace(/ Public Cloud Databases(?= |$)/, '')
    .replace(/\s*\((for )?region #REGION#\)/gi, '')
    .replace(/\s*\(#REGION#\)/g, '')
    .replace(/\s+(on|in|for) (region )?#REGION#/gi, '')
    .trim();
}

/** Keeps the consumption prices of every addon of the catalogue. */
export function normalizeOvhCatalog(body: unknown): OvhPlanPrice[] {
  const addons = (body as { addons?: unknown } | null)?.addons;
  if (!Array.isArray(addons)) throw new Error('the OVHcloud catalog answer has no addons array');
  const prices: OvhPlanPrice[] = [];
  for (const raw of addons) {
    if (!raw || typeof raw !== 'object') continue;
    const addon = raw as Record<string, unknown>;
    const planCode = text(addon.planCode);
    if (!planCode || !Array.isArray(addon.pricings)) continue;
    const { base, location } = ovhLocation(planCode);
    for (const pricingRaw of addon.pricings) {
      if (!pricingRaw || typeof pricingRaw !== 'object') continue;
      const pricing = pricingRaw as Record<string, unknown>;
      const capacities = Array.isArray(pricing.capacities) ? pricing.capacities : [];
      if (!capacities.includes('consumption')) continue;
      if (typeof pricing.price !== 'number' || pricing.price < 0) continue;
      prices.push({
        planCode,
        base,
        location,
        name: cleanName(text(addon.invoiceName)) || base,
        description: text(pricing.description),
        period: periodOf(planCode, pricing),
        price: pricing.price / PRICE_SCALE,
      });
    }
  }
  return prices;
}

/** The rows of one resource for one location variant. */
export function ovhRows(prices: OvhPlanPrice[], query: OvhPriceQuery, region: string): PriceRow[] {
  const rows: PriceRow[] = [];
  for (const entry of prices) {
    if (entry.location !== region) continue;
    if (!query.planPrefixes.some((prefix) => entry.planCode.startsWith(prefix))) continue;
    if (query.excludePlans?.some((word) => entry.planCode.includes(word))) continue;
    const meter = entry.description
      ? entry.description.charAt(0).toUpperCase() + entry.description.slice(1)
      : entry.period;
    rows.push({
      product: entry.name,
      sku: entry.base,
      meter,
      unit: query.per ? `1 ${query.per}/${entry.period}` : `1 ${entry.period}`,
      price: entry.price,
      tierMinimumUnits: 0,
      code: entry.planCode,
    });
  }
  return sortRows(uniqueRows(rows));
}

export async function fetchOvhCatalog(
  subsidiary: string,
  context: SourceContext
): Promise<OvhPlanPrice[]> {
  const url = `${OVH_CATALOG_URL}?ovhSubsidiary=${encodeURIComponent(subsidiary)}`;
  return normalizeOvhCatalog(await fetchJson(context, url, 'the OVHcloud catalog'));
}

export async function loadOvhPrices(
  query: OvhPriceQuery,
  region: string,
  currency: string,
  context: SourceContext
): Promise<SourceResult> {
  const subsidiary = OVH_SUBSIDIARIES[currency];
  if (!subsidiary) throw new Error(`no OVHcloud subsidiary sells in ${currency}`);
  const catalog = await cachedDataset(context, `ovh|catalog|${subsidiary}`, () =>
    fetchOvhCatalog(subsidiary, context)
  );
  return { rows: ovhRows(catalog.value, query, region), fetchedAt: catalog.fetchedAt };
}
