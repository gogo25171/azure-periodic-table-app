/* src/server/tokens.ts */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { logger } from '@/lib/logger';
import { ensureWritable, resolveDataDir, writeFileAtomic } from './data-dir';
import { processSingleton } from './singleton';

/**
 * API tokens of the MCP server and the REST API (token access mode).
 *
 * Two sources, merged:
 * - `API_TOKENS` in the environment, `name:secret` or `name:sha256:<hex>`
 *   pairs separated by commas: for deployments configured as code;
 * - tokens created from /admin, stored in `<DATA_DIR>/tokens.json` (or in
 *   memory when DATA_DIR is unset).
 *
 * Only the SHA-256 hash of a secret is kept, in memory as on disk: a created
 * secret is shown once, in the answer of the admin request that created it,
 * and can never be read back. Secrets are 256 random bits, so a fast hash is
 * enough (no password stretching is needed to resist guessing). Lookups hash
 * the candidate and compare it with every stored hash in constant time.
 */

export type TokenSource = 'env' | 'admin';

/** What the admin page and the call log may know about a token. */
export type TokenInfo = {
  name: string;
  source: TokenSource;
  /** First characters of an admin-created secret, to recognise it. */
  prefix?: string;
  createdAt?: string;
  /** Last accepted request since the server started (memory only). */
  lastUsedAt?: string;
};

export type TokenRecord = TokenInfo & {
  /** SHA-256 of the secret, hexadecimal. */
  hash: string;
};

/** Prefix of the generated secrets, so a leaked one is easy to search for. */
export const TOKEN_PREFIX = 'cpt_';
/** Secrets shorter than this are refused in API_TOKENS: a token must not be guessable. */
export const MIN_SECRET_LENGTH = 16;
/** Characters of a generated secret shown on the admin page. */
const VISIBLE_PREFIX = TOKEN_PREFIX.length + 4;
export const TOKEN_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,40}$/;
const HASH_PATTERN = /^[0-9a-f]{64}$/;
/** Admin-created tokens, a guard against a runaway script. */
export const MAX_TOKENS = 100;
const FILE_VERSION = 1;

export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}

/** New random secret: `cpt_` followed by 32 random bytes in base64url. */
export function generateSecret(): string {
  return `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
}

export type ParsedTokens = {
  tokens: TokenRecord[];
  /** Entries refused (bad name, short secret, duplicate): names only, never secrets. */
  ignored: string[];
};

/**
 * Parses API_TOKENS. The secret of a pair is hashed at once; `sha256:<hex>`
 * gives the hash directly, so the environment does not even hold the secret.
 */
export function parseEnvTokens(value: string | undefined): ParsedTokens {
  const tokens: TokenRecord[] = [];
  const ignored: string[] = [];
  const entries = (value ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);
  entries.forEach((entry, index) => {
    const separator = entry.indexOf(':');
    const name = separator > 0 ? entry.slice(0, separator).trim() : '';
    const secret = separator > 0 ? entry.slice(separator + 1).trim() : '';
    const label = TOKEN_NAME_PATTERN.test(name) ? name : `#${index + 1}`;
    const hashed = /^sha256:/i.exec(secret) ? secret.slice('sha256:'.length).toLowerCase() : undefined;
    const valid =
      TOKEN_NAME_PATTERN.test(name) &&
      !/\s/.test(secret) &&
      (hashed !== undefined ? HASH_PATTERN.test(hashed) : secret.length >= MIN_SECRET_LENGTH);
    if (!valid) {
      ignored.push(label);
      return;
    }
    const hash = hashed ?? hashSecret(secret);
    if (tokens.some((token) => token.name === name || token.hash === hash)) {
      ignored.push(label);
      return;
    }
    tokens.push({ name, source: 'env', hash });
  });
  return { tokens, ignored };
}

/**
 * Record whose hash matches `candidate`, compared in constant time: every
 * hash has the same length and every record is compared, so neither the
 * length of a secret nor its position shows in the response time.
 */
export function matchToken<T extends { hash: string }>(candidate: string | undefined, records: T[]): T | undefined {
  if (!candidate) return undefined;
  const given = Buffer.from(hashSecret(candidate), 'hex');
  let found: T | undefined;
  for (const record of records) {
    const stored = Buffer.from(record.hash, 'hex');
    if (stored.length === given.length && timingSafeEqual(given, stored) && !found) found = record;
  }
  return found;
}

function publicInfo({ hash: _hash, ...info }: TokenRecord): TokenInfo {
  return info;
}

export type CreateResult =
  | { ok: true; token: TokenInfo; secret: string }
  | { ok: false; error: 'invalid-name' | 'duplicate' | 'limit' | 'write-failed' };

export type RevokeResult =
  | { ok: true; token: TokenInfo }
  | { ok: false; error: 'not-found' | 'env-token' | 'write-failed' };

export type TokenStoreStatus = {
  /** File of the admin-created tokens; none means memory only. */
  file?: string;
  persistent: boolean;
  /** Problem with the stored file, if any. */
  error?: string;
  /** API_TOKENS entries refused, by name or position. */
  ignored: string[];
};

export type TokenStoreOptions = {
  /** Value of API_TOKENS. */
  envTokens?: string;
  /** Directory of tokens.json; none keeps the created tokens in memory. */
  dataDir?: string;
  now?: () => Date;
  /** Secret generator (tests). */
  generate?: () => string;
};

export function createTokenStore(options: TokenStoreOptions = {}) {
  const now = options.now ?? (() => new Date());
  const generate = options.generate ?? generateSecret;
  const env = parseEnvTokens(options.envTokens);
  const persistent = ensureWritable(options.dataDir);
  const file = options.dataDir ? path.join(options.dataDir, 'tokens.json') : undefined;
  let error = options.dataDir && !persistent ? 'DATA_DIR is not writable' : undefined;
  let created: TokenRecord[] = [];
  const lastUsed = new Map<string, string>();

  if (env.ignored.length) {
    logger.warn(
      'tokens',
      `API_TOKENS: ignored ${env.ignored.join(', ')} (expected name:secret or name:sha256:<hex>, a name of letters, digits, . _ -, a secret of ${MIN_SECRET_LENGTH}+ characters, no duplicates)`
    );
  }

  if (file && fs.existsSync(file)) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { tokens?: unknown };
      if (!Array.isArray(raw.tokens)) throw new Error('no tokens array');
      created = raw.tokens.flatMap((entry): TokenRecord[] => {
        const record = entry as Partial<TokenRecord>;
        const valid =
          typeof record.name === 'string' &&
          TOKEN_NAME_PATTERN.test(record.name) &&
          typeof record.hash === 'string' &&
          HASH_PATTERN.test(record.hash) &&
          !env.tokens.some((token) => token.name === record.name);
        if (!valid) return [];
        return [
          {
            name: record.name as string,
            source: 'admin',
            hash: record.hash as string,
            ...(typeof record.prefix === 'string' && { prefix: record.prefix.slice(0, VISIBLE_PREFIX) }),
            ...(typeof record.createdAt === 'string' && { createdAt: record.createdAt }),
          },
        ];
      });
      if (created.length !== raw.tokens.length) {
        logger.warn('tokens', `${raw.tokens.length - created.length} invalid entries of tokens.json ignored`);
      }
    } catch (cause) {
      error = `tokens.json ignored (${(cause as Error).message}); only API_TOKENS apply`;
      logger.error('tokens', error);
      created = [];
    }
  }

  function all(): TokenRecord[] {
    return [...env.tokens, ...created];
  }

  function persist(next: TokenRecord[]) {
    if (!file || !persistent) return;
    const tokens = next.map(({ name, hash, prefix, createdAt }) => ({ name, hash, prefix, createdAt }));
    writeFileAtomic(file, `${JSON.stringify({ version: FILE_VERSION, tokens }, null, 2)}\n`);
  }

  function withUsage(record: TokenRecord): TokenInfo {
    const used = lastUsed.get(record.name);
    return { ...publicInfo(record), ...(used && { lastUsedAt: used }) };
  }

  return {
    /** Every token, without its hash: environment ones first. */
    list: (): TokenInfo[] => all().map(withUsage),
    count: (): number => env.tokens.length + created.length,
    /** The token whose secret is `candidate`, if any; records its use. */
    verify(candidate: string | undefined): TokenInfo | undefined {
      const record = matchToken(candidate, all());
      if (!record) return undefined;
      lastUsed.set(record.name, now().toISOString());
      return withUsage(record);
    },
    /** Creates a token; its secret is returned once and never stored. */
    create(name: unknown): CreateResult {
      if (typeof name !== 'string' || !TOKEN_NAME_PATTERN.test(name)) return { ok: false, error: 'invalid-name' };
      if (all().some((token) => token.name === name)) return { ok: false, error: 'duplicate' };
      if (created.length >= MAX_TOKENS) return { ok: false, error: 'limit' };
      const secret = generate();
      const record: TokenRecord = {
        name,
        source: 'admin',
        hash: hashSecret(secret),
        prefix: secret.slice(0, VISIBLE_PREFIX),
        createdAt: now().toISOString(),
      };
      const next = [...created, record];
      try {
        persist(next);
      } catch (cause) {
        logger.error('tokens', `Cannot write ${file}`, cause);
        return { ok: false, error: 'write-failed' };
      }
      created = next;
      if (error?.startsWith('tokens.json ignored')) error = undefined;
      return { ok: true, token: publicInfo(record), secret };
    },
    /** Revokes an admin-created token at once; API_TOKENS ones need an environment change. */
    revoke(name: unknown): RevokeResult {
      const record = created.find((token) => token.name === name);
      if (!record) {
        return env.tokens.some((token) => token.name === name)
          ? { ok: false, error: 'env-token' }
          : { ok: false, error: 'not-found' };
      }
      const next = created.filter((token) => token !== record);
      try {
        persist(next);
      } catch (cause) {
        logger.error('tokens', `Cannot write ${file}`, cause);
        return { ok: false, error: 'write-failed' };
      }
      created = next;
      lastUsed.delete(record.name);
      return { ok: true, token: publicInfo(record) };
    },
    status: (): TokenStoreStatus => ({
      ...(file && persistent && { file }),
      persistent,
      ...(error && { error }),
      ignored: env.ignored,
    }),
  };
}

export type TokenStore = ReturnType<typeof createTokenStore>;

/** The tokens of this server, from API_TOKENS and DATA_DIR (read once, at first use). */
export function tokenStore(): TokenStore {
  return processSingleton('tokens', () =>
    createTokenStore({ envTokens: process.env.API_TOKENS, dataDir: resolveDataDir().path })
  );
}
