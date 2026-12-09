/* src/server/singleton.ts */

/**
 * One instance per Node process. Next bundles App Router routes and Pages
 * Router API routes separately, so a plain module-level `const` can exist
 * twice in the same server (and is recreated on every hot reload in
 * development). Keeping the instance on `globalThis` under a registered
 * symbol makes the settings, the call log and the rate limits shared by
 * every route.
 */
export function processSingleton<T>(key: string, create: () => T): T {
  const symbol = Symbol.for(`cloud-periodic-table.${key}`);
  const store = globalThis as unknown as Record<symbol, T | undefined>;
  if (store[symbol] === undefined) store[symbol] = create();
  return store[symbol] as T;
}

/** Drops a process singleton, so the next call creates it again (tests). */
export function resetProcessSingleton(key: string): void {
  const symbol = Symbol.for(`cloud-periodic-table.${key}`);
  delete (globalThis as unknown as Record<symbol, unknown>)[symbol];
}
