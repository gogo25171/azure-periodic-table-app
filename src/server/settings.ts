/* src/server/settings.ts */

import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { envFlag } from '@/config';
import { ENABLE_CHAT } from '@/app/constants';
import { logger } from '@/lib/logger';
import { callLog, type SettingChange } from './call-log';
import { ensureWritable, resolveDataDir, writeFileAtomic } from './data-dir';
import { processSingleton } from './singleton';

/**
 * Runtime settings changed from /admin without a redeploy.
 *
 * The environment gives the defaults; the admin page stores overrides in
 * `<DATA_DIR>/settings.json` (or in memory when DATA_DIR is unset), and the
 * stored values win. Only the values the admin changed are stored, so an
 * untouched setting keeps following its environment variable.
 *
 * To add a section (for instance `chat.provider` and `chat.model`), add its
 * fields to the schema below and their environment defaults to
 * `settingsDefaults()`: overrides, validation, diffing, the audit log and the
 * admin POST follow. Never put a secret here: the file is plain JSON and the
 * admin page shows the values; keys and tokens stay in the environment.
 *
 * EXTENSION POINT (AI providers of the chat). The multi-provider chat adds,
 * in `chat` of both schemas, `provider: z.enum(AI_PROVIDERS)` and
 * `model: z.string().max(100)` (plus `maxTokens` if wanted), defaulted from
 * AI_PROVIDER / AI_MODEL in `settingsDefaults()`. The API keys stay in the
 * environment (OPENAI_API_KEY, ANTHROPIC_API_KEY...): the admin page only
 * shows whether each is set, through `chatConfigured()` in
 * src/server/public-settings.ts, which then checks the key of the selected
 * provider. /api/generate reads `getSettings().chat` per request, so a change
 * applies without a restart. See docs/contributing/api-extensions.md.
 */

export const ACCESS_MODES = ['public', 'token'] as const;
export type StoredAccess = (typeof ACCESS_MODES)[number];

const limitsSchema = z.strictObject({
  perMinute: z.number().int().min(1).max(100_000),
  perDay: z.number().int().min(1).max(10_000_000),
});

const surfaceSchema = z.strictObject({
  /** The surface answers at all (404 otherwise). */
  enabled: z.boolean(),
  /** `token` requires a Bearer token of API_TOKENS. */
  access: z.enum(ACCESS_MODES),
  /** Calls per client (token or hashed address). */
  rateLimit: limitsSchema,
});

export const settingsSchema = z.strictObject({
  mcp: surfaceSchema,
  api: surfaceSchema,
  chat: z.strictObject({
    enabled: z.boolean(),
    /** Questions per visitor. */
    quota: limitsSchema,
  }),
  usage: z.strictObject({
    /** Umami events and script; only effective when Umami is configured. */
    enabled: z.boolean(),
  }),
});

export type Settings = z.infer<typeof settingsSchema>;
export type RateLimits = Settings['mcp']['rateLimit'];
export type SurfaceSettings = Settings['mcp'];

const limitsPatch = z.strictObject({
  perMinute: limitsSchema.shape.perMinute.optional(),
  perDay: limitsSchema.shape.perDay.optional(),
});

const surfacePatch = z.strictObject({
  enabled: z.boolean().optional(),
  access: z.enum(ACCESS_MODES).optional(),
  rateLimit: limitsPatch.optional(),
});

/**
 * Partial copy of the schema: what the admin page may send, and what the file
 * holds. Unknown keys are refused here; the file loader drops them first
 * (they may come from a newer version of the app).
 */
export const settingsPatchSchema = z.strictObject({
  mcp: surfacePatch.optional(),
  api: surfacePatch.optional(),
  chat: z.strictObject({ enabled: z.boolean().optional(), quota: limitsPatch.optional() }).optional(),
  usage: z.strictObject({ enabled: z.boolean().optional() }).optional(),
});

export type SettingsOverrides = z.infer<typeof settingsPatchSchema>;

const FILE_VERSION = 1;

function limit(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function accessMode(value: string | undefined): StoredAccess {
  return value?.trim().toLowerCase() === 'token' ? 'token' : 'public';
}

/**
 * Defaults from the environment. NEXT_PUBLIC_ENABLE_MCP is inlined at build
 * time, so it is read literally as the last fallback of MCP_ENABLED.
 */
export function settingsDefaults(env: Record<string, string | undefined> = process.env): Settings {
  const mcpBuildFlag = envFlag(env.NEXT_PUBLIC_ENABLE_MCP ?? process.env.NEXT_PUBLIC_ENABLE_MCP, false);
  return {
    mcp: {
      enabled: envFlag(env.MCP_ENABLED, mcpBuildFlag),
      access: accessMode(env.MCP_ACCESS),
      rateLimit: {
        perMinute: limit(env.MCP_RATE_LIMIT_PER_MINUTE, 60),
        perDay: limit(env.MCP_RATE_LIMIT_PER_DAY, 5000),
      },
    },
    api: {
      enabled: envFlag(env.API_ENABLED, false),
      access: accessMode(env.API_ACCESS),
      rateLimit: {
        perMinute: limit(env.API_RATE_LIMIT_PER_MINUTE, 60),
        perDay: limit(env.API_RATE_LIMIT_PER_DAY, 5000),
      },
    },
    chat: {
      enabled: envFlag(env.CHAT_ENABLED, ENABLE_CHAT),
      quota: {
        perMinute: limit(env.CHAT_QUOTA_PER_MINUTE, 5),
        perDay: limit(env.CHAT_QUOTA_PER_DAY, 20),
      },
    },
    usage: { enabled: envFlag(env.USAGE_TRACKING_ENABLED, true) },
  };
}

type Plain = Record<string, unknown>;

function isPlain(value: unknown): value is Plain {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Deep merge of plain objects; `patch` wins, `undefined` keeps the base. */
export function mergeDeep<T>(base: T, patch: unknown): T {
  if (!isPlain(base) || !isPlain(patch)) return (patch === undefined ? base : patch) as T;
  const result: Plain = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    result[key] = mergeDeep(result[key], value);
  }
  return result as T;
}

/** Flattens to `a.b.c` keys, for diffs and the admin page. */
export function flatten(value: unknown, prefix = ''): Record<string, unknown> {
  if (!isPlain(value)) return prefix ? { [prefix]: value } : {};
  return Object.entries(value).reduce<Record<string, unknown>>(
    (all, [key, child]) => ({ ...all, ...flatten(child, prefix ? `${prefix}.${key}` : key) }),
    {}
  );
}

/** Settings that differ between two versions, as `key: from -> to`. */
export function diffSettings(before: Settings, after: Settings): SettingChange[] {
  const old = flatten(before);
  const next = flatten(after);
  return Object.keys(next)
    .filter((key) => old[key] !== next[key])
    .map((key) => ({ key, from: old[key], to: next[key] }));
}

/** Keeps only the keys that exist in `shape` (the defaults), at every level. */
export function pickKnown(value: unknown, shape: unknown): unknown {
  if (!isPlain(value) || !isPlain(shape)) return value;
  const result: Plain = {};
  for (const [key, child] of Object.entries(value)) {
    if (key in shape) result[key] = pickKnown(child, shape[key]);
  }
  return result;
}

/** Removes the overrides equal to the default, so they follow the environment again. */
function pruneOverrides(overrides: unknown, defaults: unknown): unknown {
  if (!isPlain(overrides)) return overrides === defaults ? undefined : overrides;
  const result: Plain = {};
  for (const [key, value] of Object.entries(overrides)) {
    const pruned = pruneOverrides(value, isPlain(defaults) ? defaults[key] : undefined);
    if (pruned !== undefined && !(isPlain(pruned) && Object.keys(pruned).length === 0)) {
      result[key] = pruned;
    }
  }
  return result;
}

export type SettingsStatus = {
  /** Where the overrides are stored; none means memory only. */
  file?: string;
  /** DATA_DIR is set, accepted and writable. */
  persistent: boolean;
  /** Problem with DATA_DIR or with the stored file, if any. */
  error?: string;
  updatedAt?: string;
};

export type UpdateResult =
  | { ok: true; settings: Settings; changes: SettingChange[] }
  | { ok: false; error: 'invalid' | 'write-failed'; issues?: string[] };

export type SettingsStoreOptions = {
  env?: Record<string, string | undefined>;
  /** Directory of settings.json; none keeps the overrides in memory. */
  dataDir?: string;
  /** Reason the data directory was refused, shown on the admin page. */
  dataDirError?: string;
  /** Receives every change, for the audit log. */
  onChange?: (action: string, changes: SettingChange[], ip?: string) => void;
};

function issuesOf(error: z.ZodError): string[] {
  return error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`);
}

export function createSettingsStore(options: SettingsStoreOptions = {}) {
  const defaults = settingsDefaults(options.env);
  const persistent = ensureWritable(options.dataDir);
  const file = options.dataDir ? path.join(options.dataDir, 'settings.json') : undefined;
  let error = options.dataDirError ?? (options.dataDir && !persistent ? 'DATA_DIR is not writable' : undefined);
  let overrides: SettingsOverrides = {};
  let updatedAt: string | undefined;

  // Load once: the admin page is the only writer while the server runs.
  if (file && fs.existsSync(file)) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Plain;
      // `version` and `updatedAt` are not settings: pickKnown drops them.
      const stamp = raw.updatedAt;
      const stored = raw;
      const parsed = settingsPatchSchema.safeParse(pickKnown(stored, defaults));
      if (!parsed.success) throw new Error(issuesOf(parsed.error).join('; '));
      const effective = settingsSchema.safeParse(mergeDeep(defaults, parsed.data));
      if (!effective.success) throw new Error(issuesOf(effective.error).join('; '));
      overrides = parsed.data;
      updatedAt = typeof stamp === 'string' ? stamp : undefined;
    } catch (cause) {
      error = `settings.json ignored (${(cause as Error).message}); the environment defaults apply`;
      logger.error('settings', error);
    }
  }

  let current: Settings = mergeDeep(defaults, overrides);

  function persist(next: SettingsOverrides, stamp: string) {
    if (!file || !persistent) return;
    writeFileAtomic(file, `${JSON.stringify({ version: FILE_VERSION, updatedAt: stamp, ...next }, null, 2)}\n`);
  }

  function apply(nextOverrides: SettingsOverrides, action: string, ip?: string): UpdateResult {
    const effective = settingsSchema.safeParse(mergeDeep(defaults, nextOverrides));
    if (!effective.success) return { ok: false, error: 'invalid', issues: issuesOf(effective.error) };
    const pruned = (pruneOverrides(nextOverrides, defaults) ?? {}) as SettingsOverrides;
    const changes = diffSettings(current, effective.data);
    const stamp = new Date().toISOString();
    try {
      persist(pruned, stamp);
    } catch (cause) {
      logger.error('settings', `Cannot write ${file}`, cause);
      return { ok: false, error: 'write-failed' };
    }
    overrides = pruned;
    current = effective.data;
    updatedAt = stamp;
    // A file that was refused at start is now replaced by a valid one.
    if (persistent && error?.startsWith('settings.json ignored')) error = undefined;
    if (changes.length) options.onChange?.(action, changes, ip);
    return { ok: true, settings: current, changes };
  }

  return {
    /** Effective settings: environment defaults merged with the overrides. */
    get: (): Settings => current,
    defaults: (): Settings => defaults,
    overrides: (): SettingsOverrides => overrides,
    status: (): SettingsStatus => ({
      ...(file && persistent && { file }),
      persistent,
      ...(error && { error }),
      ...(updatedAt && { updatedAt }),
    }),
    /** Validates a partial change, stores it and reports what changed. */
    update(patch: unknown, ip?: string): UpdateResult {
      const parsed = settingsPatchSchema.safeParse(patch);
      if (!parsed.success) return { ok: false, error: 'invalid', issues: issuesOf(parsed.error) };
      return apply(mergeDeep(overrides, parsed.data), 'update', ip);
    },
    /** Drops every override: the environment defaults apply again. */
    reset(ip?: string): UpdateResult {
      return apply({}, 'reset', ip);
    },
  };
}

export type SettingsStore = ReturnType<typeof createSettingsStore>;

/** The settings of this server, from the environment and DATA_DIR. */
export function settingsStore(): SettingsStore {
  return processSingleton('settings', () => {
    const dataDir = resolveDataDir();
    if (dataDir.error) logger.error('settings', dataDir.error);
    return createSettingsStore({
      dataDir: dataDir.path,
      dataDirError: dataDir.error,
      onChange: (action, changes, ip) => callLog().audit(action, changes, ip),
    });
  });
}

/** Shortcut for the effective settings. */
export function getSettings(): Settings {
  return settingsStore().get();
}
