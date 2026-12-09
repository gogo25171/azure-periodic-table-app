/* src/server/call-log.ts */

import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { logger } from '@/lib/logger';
import { ensureWritable, resolveDataDir } from './data-dir';
import { processSingleton } from './singleton';

/**
 * Log of the calls made to the public surfaces (MCP tools, REST routes, chat
 * questions, admin actions) and of every settings change.
 *
 * Each entry is written as one structured line through the shared logger,
 * kept in a ring buffer for the admin page and, when DATA_DIR is set,
 * appended to `calls.jsonl`. It never holds a token value, a password or a
 * raw address: tokens are named, addresses hashed with a per-process salt.
 */

export type Surface = 'mcp' | 'api' | 'chat' | 'admin';

export type CallEntry = {
  kind: 'call';
  /** ISO time the request arrived. */
  time: string;
  surface: Surface;
  /** Tool name for MCP, route name for the REST API, action otherwise. */
  name: string;
  /** MCP clientInfo name on `initialize`, otherwise the User-Agent. */
  client?: string;
  /** Name of the API token used, never its value. */
  token?: string;
  /** Anonymised address (see anonymizeAddress). */
  ip?: string;
  /** HTTP status of the answer. */
  status: number;
  /** False for a refused request or a failed tool call. */
  ok: boolean;
  durationMs: number;
};

export type SettingChange = { key: string; from: unknown; to: unknown };

export type AuditEntry = {
  kind: 'settings';
  time: string;
  /** What triggered the change, e.g. `admin` or `admin-reset`. */
  action: string;
  ip?: string;
  changes: SettingChange[];
};

export type LogEntry = CallEntry | AuditEntry;

export type CallCounter = {
  surface: Surface;
  name: string;
  calls: number;
  /** Answers with ok = false (refused requests, failed tool calls). */
  errors: number;
  /** 401 and 403 answers. */
  denied: number;
  /** 429 answers. */
  limited: number;
  totalDurationMs: number;
  lastAt: string;
};

export type CallLogOptions = {
  /** Entries kept in memory. */
  capacity?: number;
  /** JSONL file the entries are appended to; none keeps them in memory only. */
  file?: string;
  /** Size beyond which the file is renamed to `<file>.1` (replacing the previous one) and started again. */
  maxFileBytes?: number;
  /** Appends between two size checks of the file. */
  rotationCheckEvery?: number;
};

const DEFAULT_CAPACITY = 200;
/** Upper bound of CALL_LOG_SIZE: the buffer lives in memory. */
export const MAX_CAPACITY = 10_000;
const DEFAULT_MAX_FILE_BYTES = 5 * 1024 * 1024;
/** How many appends between two size checks of the file. */
const ROTATION_CHECK_EVERY = 100;

const SALT = processSingleton('ip-salt', () => randomBytes(16).toString('hex'));

/**
 * Short, salted hash of an address: enough to tell clients apart in the log
 * and the rate limits, useless to recover the address. The salt changes on
 * every restart, so hashes are not comparable across restarts.
 */
export function anonymizeAddress(address: string, salt: string = SALT): string {
  return createHash('sha256').update(`${salt}:${address}`).digest('hex').slice(0, 16);
}

/** Positive integer from the environment, or the fallback. */
function positive(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** Keeps the free-text fields of an entry short and on one line. */
export function cleanLabel(value: string | undefined | null, max = 80): string | undefined {
  if (!value) return undefined;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
  return cleaned || undefined;
}

export function createCallLog(options: CallLogOptions = {}) {
  const capacity = Math.min(MAX_CAPACITY, Math.max(1, options.capacity ?? DEFAULT_CAPACITY));
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const checkEvery = Math.max(1, options.rotationCheckEvery ?? ROTATION_CHECK_EVERY);
  const buffer: LogEntry[] = [];
  const counters = new Map<string, CallCounter>();
  const startedAt = new Date().toISOString();
  let writes = 0;
  let pending: Promise<void> = Promise.resolve();
  let fileError = false;

  function rotateIfNeeded(file: string) {
    try {
      if (fs.statSync(file).size > maxFileBytes) fs.renameSync(file, `${file}.1`);
    } catch {
      // No file yet.
    }
  }

  function append(entry: LogEntry) {
    const file = options.file;
    if (!file) return;
    const line = `${JSON.stringify(entry)}\n`;
    pending = pending.then(async () => {
      try {
        writes += 1;
        if ((writes - 1) % checkEvery === 0) rotateIfNeeded(file);
        await fs.promises.appendFile(file, line, { encoding: 'utf8', mode: 0o600 });
        fileError = false;
      } catch (error) {
        if (!fileError) logger.warn('calls', `Cannot append to ${file}`, error);
        fileError = true;
      }
    });
  }

  function push(entry: LogEntry) {
    buffer.push(entry);
    if (buffer.length > capacity) buffer.splice(0, buffer.length - capacity);
    append(entry);
  }

  function count(entry: CallEntry) {
    const key = `${entry.surface}:${entry.name}`;
    const counter = counters.get(key) ?? {
      surface: entry.surface,
      name: entry.name,
      calls: 0,
      errors: 0,
      denied: 0,
      limited: 0,
      totalDurationMs: 0,
      lastAt: entry.time,
    };
    counter.calls += 1;
    if (!entry.ok) counter.errors += 1;
    if (entry.status === 401 || entry.status === 403) counter.denied += 1;
    if (entry.status === 429) counter.limited += 1;
    counter.totalDurationMs += entry.durationMs;
    counter.lastAt = entry.time;
    counters.set(key, counter);
  }

  return {
    /** Records one call. Free-text fields are trimmed to one short line. */
    record(call: Omit<CallEntry, 'kind' | 'time'> & { time?: string }): CallEntry {
      const entry: CallEntry = {
        kind: 'call',
        time: call.time ?? new Date().toISOString(),
        surface: call.surface,
        name: cleanLabel(call.name, 64) ?? 'unknown',
        ...(cleanLabel(call.client) && { client: cleanLabel(call.client) }),
        ...(cleanLabel(call.token, 40) && { token: cleanLabel(call.token, 40) }),
        ...(call.ip && { ip: call.ip }),
        status: call.status,
        ok: call.ok,
        durationMs: Math.max(0, Math.round(call.durationMs)),
      };
      count(entry);
      push(entry);
      logger.info('calls', JSON.stringify(entry));
      return entry;
    },
    /** Records a settings change (what, when, old and new values). */
    audit(action: string, changes: SettingChange[], ip?: string): AuditEntry {
      const entry: AuditEntry = {
        kind: 'settings',
        time: new Date().toISOString(),
        action,
        ...(ip && { ip }),
        changes,
      };
      push(entry);
      // Warn, so the change shows with the production default log level.
      logger.warn('settings', JSON.stringify(entry));
      return entry;
    },
    /** Latest entries, newest first. */
    recent(limit = capacity): LogEntry[] {
      return buffer.slice(-limit).reverse();
    },
    /** Counters per surface and name since the server started. */
    counters(): CallCounter[] {
      return [...counters.values()].sort(
        (a, b) => a.surface.localeCompare(b.surface) || b.calls - a.calls || a.name.localeCompare(b.name)
      );
    },
    startedAt: () => startedAt,
    capacity: () => capacity,
    file: () => options.file,
    /** Resolves once every pending append is written (tests, shutdown). */
    flush: () => pending,
  };
}

export type CallLog = ReturnType<typeof createCallLog>;

/** The call log of this server, configured from DATA_DIR, CALL_LOG_SIZE and CALL_LOG_MAX_BYTES. */
export function callLog(): CallLog {
  return processSingleton('call-log', () => {
    const dataDir = resolveDataDir();
    const file =
      dataDir.path && ensureWritable(dataDir.path) ? path.join(dataDir.path, 'calls.jsonl') : undefined;
    return createCallLog({
      capacity: positive(process.env.CALL_LOG_SIZE, DEFAULT_CAPACITY),
      maxFileBytes: positive(process.env.CALL_LOG_MAX_BYTES, DEFAULT_MAX_FILE_BYTES),
      file,
    });
  });
}
