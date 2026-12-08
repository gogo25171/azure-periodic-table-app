/* src/lib/ttl-cache.ts
 *
 * Small in-memory cache with a time to live, used on the server to avoid
 * calling an external API again for every visitor. It lives in the memory of
 * the Node.js process: a restart empties it, and each instance of a scaled-out
 * deployment keeps its own copy, which is fine for public catalogue data.
 */

type Entry<T> = { value: T; expiresAt: number };

export type TtlCacheOptions = {
  /** Oldest entries are dropped beyond this count. Default: 500. */
  maxEntries?: number;
  /** Clock in milliseconds, replaceable in tests. Default: Date.now. */
  now?: () => number;
};

export class TtlCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly pending = new Map<string, Promise<T>>();
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(options: TtlCacheOptions = {}) {
    this.maxEntries = options.maxEntries ?? 500;
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.entries.size;
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T, ttlMs: number): void {
    if (ttlMs <= 0) return;
    // Re-inserting moves the key to the end of the Map, so the first key is
    // always the oldest one.
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt: this.now() + ttlMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  clear(): void {
    this.entries.clear();
    this.pending.clear();
  }

  /**
   * Returns the cached value, or runs `load` once and caches its result.
   * Concurrent calls for the same key share the same promise, so a burst of
   * visitors on a cold cache still triggers a single upstream request. A
   * rejected load is not cached.
   */
  async getOrLoad(key: string, load: () => Promise<T>, ttlMs: number): Promise<T> {
    const cached = this.get(key);
    if (cached !== undefined) return cached;

    const inFlight = this.pending.get(key);
    if (inFlight) return inFlight;

    const promise = load()
      .then((value) => {
        this.set(key, value, ttlMs);
        return value;
      })
      .finally(() => {
        this.pending.delete(key);
      });
    this.pending.set(key, promise);
    return promise;
  }
}
