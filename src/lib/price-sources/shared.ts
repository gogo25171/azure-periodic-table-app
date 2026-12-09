/* src/lib/price-sources/shared.ts
 *
 * Plumbing shared by the price sources: the row every source answers, the
 * fetch signature the tests replace, the errors the caller turns into status
 * codes, and the cache of whole catalogues (one OVHcloud or Scaleway catalogue
 * serves every resource of the provider, one AWS offer file every resource of
 * the service).
 *
 * Self-contained on purpose: the files of src/lib/price-sources/ only import
 * each other (relative paths, no `@/` alias, no site code, no Next.js API), so
 * a price importer outside the site, such as the planned price database
 * service, can reuse them as they are. Keep it that way: a test checks it.
 */

/** One price of the provider's public catalogue. */
export type PriceRow = {
  product: string;
  sku: string;
  meter: string;
  /** Billing unit, e.g. "1 Hour", "1/Month", "10K", "1 GB/Month". */
  unit: string;
  /** Price of one unit, in the currency asked. */
  price: number;
  /** The price applies from this usage onwards (tiered meters); 0 otherwise. */
  tierMinimumUnits: number;
  /**
   * Stable technical id of the price when the provider has one (AWS usage
   * type without its region prefix, OVHcloud plan code, Scaleway SKU, Google
   * SKU id).
   */
  code?: string;
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type Env = Record<string, string | undefined>;

export type Dataset<T> = { value: T; fetchedAt: string };

/**
 * Cache of whole catalogues. Any object with this method fits: the site
 * passes its in-memory TtlCache (src/lib/ttl-cache.ts), an importer can pass
 * a cache that never keeps anything.
 */
export type DatasetCache = {
  getOrLoad(
    key: string,
    load: () => Promise<Dataset<unknown>>,
    ttlMs: number
  ): Promise<Dataset<unknown>>;
};

/** What every source needs besides the query, the region and the currency. */
export type SourceContext = {
  fetchImpl: FetchLike;
  env: Env;
  /** Cache of whole catalogues, shared by every resource of a provider. */
  datasets: DatasetCache;
  ttlMs: number;
  now: () => Date;
};

/** What a source answers: the rows, and when the data was read upstream. */
export type SourceResult = { rows: PriceRow[]; fetchedAt: string };

export const TIMEOUT_MS = 10_000;

/** The source cannot answer on this server (missing key): not an outage. */
export class NotConfiguredError extends Error {}

/** The file to read is above the configured size limit. */
export class TooLargeError extends Error {}

/** A cache that keeps nothing: every call loads (one-shot importers, tests). */
export const noDatasetCache: DatasetCache = {
  getOrLoad: (_key, load) => load(),
};

/** Reads a dataset through the catalogue cache, one upstream load per TTL. */
export async function cachedDataset<T>(
  context: SourceContext,
  key: string,
  load: () => Promise<T>
): Promise<Dataset<T>> {
  const dataset = await context.datasets.getOrLoad(
    key,
    async () => ({ value: await load(), fetchedAt: context.now().toISOString() }),
    context.ttlMs
  );
  return dataset as Dataset<T>;
}

/** GET a JSON document, with a timeout and an error on any non-2xx answer. */
export async function fetchJson(
  context: SourceContext,
  url: string,
  label: string,
  headers: Record<string, string> = {}
): Promise<unknown> {
  const response = await context.fetchImpl(url, {
    headers: { accept: 'application/json', ...headers },
    // Cached in memory by the caller: the Next data cache would only duplicate it.
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${label} answered ${response.status}`);
  return response.json();
}

export const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** Google-style money: whole units plus nanos (billionths). */
export function moneyValue(value: unknown): number {
  if (!value || typeof value !== 'object') return NaN;
  const { units, nanos } = value as { units?: unknown; nanos?: unknown };
  const whole = units === undefined ? 0 : Number(units);
  const fraction = nanos === undefined ? 0 : Number(nanos) / 1e9;
  return whole + fraction;
}

/** True when `value` contains one of the words (case-insensitive). */
export function includesAny(value: string, words: string[] | undefined): boolean {
  if (!words?.length) return false;
  const lower = value.toLowerCase();
  return words.some((word) => lower.includes(word.toLowerCase()));
}

// ---------------------------------------------------------------------------
// Rows and units
// ---------------------------------------------------------------------------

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

/** Sorts rows by product, SKU, meter, tier, then price (in place). */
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
