/* src/lib/price-sources/shared.ts
 *
 * Plumbing shared by the server-side price sources: the fetch signature the
 * tests replace, the errors the route turns into status codes, and the cache
 * of whole catalogues (one OVHcloud or Scaleway catalogue serves every
 * resource of the provider, one AWS offer file every resource of the service).
 */

import { TtlCache } from '@/lib/ttl-cache';
import type { PriceRow } from '@/lib/price-catalog';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type Env = Record<string, string | undefined>;

/** What every source needs besides the mapping, the region and the currency. */
export type SourceContext = {
  fetchImpl: FetchLike;
  env: Env;
  /** Cache of whole catalogues, shared by every resource of a provider. */
  datasets: TtlCache<Dataset<unknown>>;
  ttlMs: number;
  now: () => Date;
};

export type Dataset<T> = { value: T; fetchedAt: string };

/** What a source answers: the rows, and when the data was read upstream. */
export type SourceResult = { rows: PriceRow[]; fetchedAt: string };

export const TIMEOUT_MS = 10_000;

/** The source cannot answer on this server (missing key): not an outage. */
export class NotConfiguredError extends Error {}

/** The file to read is above the configured size limit. */
export class TooLargeError extends Error {}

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
