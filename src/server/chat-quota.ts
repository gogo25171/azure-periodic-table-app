/* src/server/chat-quota.ts */

import { createHash } from 'node:crypto';

/**
 * Per-visitor quota of the AI chat: a fixed window per minute and per day.
 *
 * Counters live in memory, so they reset when the server restarts and are not
 * shared between instances: enough for the single Docker container this app
 * ships as, not for a fleet of serverless functions.
 */

export type QuotaLimits = { perMinute: number; perDay: number };

export type QuotaDecision =
  | { allowed: true; remaining: number }
  | { allowed: false; retryAfterSeconds: number };

const MINUTE = 60_000;
const DAY = 86_400_000;
/**
 * Clients tracked at most. Beyond, the oldest entry is dropped: a flood of
 * forged addresses cannot grow the map without bound (the dropped client
 * merely starts a new window).
 */
export const MAX_TRACKED_CLIENTS = 100_000;

type Window = { start: number; count: number };
type Counters = { minute: Window; day: Window };

export function createQuota(limits: QuotaLimits, now: () => number = Date.now, maxClients = MAX_TRACKED_CLIENTS) {
  const visitors = new Map<string, Counters>();
  let lastPrune = now();

  /** Drops the visitors whose daily window is over, at most once a minute. */
  function prune(time: number) {
    if (time - lastPrune < MINUTE) return;
    lastPrune = time;
    for (const [key, counters] of visitors) {
      if (time - counters.day.start >= DAY) visitors.delete(key);
    }
  }

  function refresh(window: Window, length: number, time: number): Window {
    return time - window.start >= length ? { start: time, count: 0 } : window;
  }

  return {
    /** Counts one question for `visitor`, unless a limit is already reached. */
    consume(visitor: string): QuotaDecision {
      const time = now();
      prune(time);
      const current = visitors.get(visitor);
      const minute = refresh(current?.minute ?? { start: time, count: 0 }, MINUTE, time);
      const day = refresh(current?.day ?? { start: time, count: 0 }, DAY, time);

      if (day.count >= limits.perDay || minute.count >= limits.perMinute) {
        visitors.set(visitor, { minute, day });
        const waits: number[] = [];
        if (day.count >= limits.perDay) waits.push(day.start + DAY - time);
        if (minute.count >= limits.perMinute) waits.push(minute.start + MINUTE - time);
        return { allowed: false, retryAfterSeconds: Math.ceil(Math.max(...waits) / 1000) };
      }

      minute.count += 1;
      day.count += 1;
      if (!current && visitors.size >= maxClients) {
        const oldest = visitors.keys().next().value;
        if (oldest !== undefined) visitors.delete(oldest);
      }
      visitors.set(visitor, { minute, day });
      return {
        allowed: true,
        remaining: Math.min(limits.perMinute - minute.count, limits.perDay - day.count),
      };
    },
    /** Number of visitors currently tracked (for tests and diagnostics). */
    size: () => visitors.size,
  };
}

/** Positive integer from the environment, or the fallback. */
export function quotaLimit(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Address of the visitor. With CLIENT_IP_HEADER (or CHAT_CLIENT_IP_HEADER) set (the header written by
 * the trusted reverse proxy, e.g. x-forwarded-for or cf-connecting-ip), the
 * last address of that header is used: it is the one the proxy appended, the
 * earlier ones are supplied by the client. Otherwise the TCP peer address.
 */
export function clientAddress(
  headers: Record<string, string | string[] | undefined>,
  remoteAddress: string | undefined,
  trustedHeader: string | undefined
): string {
  const name = trustedHeader?.trim().toLowerCase();
  if (name) {
    const raw = headers[name];
    const value = Array.isArray(raw) ? raw.join(',') : raw;
    const last = value?.split(',').map((part) => part.trim()).filter(Boolean).pop();
    if (last) return last;
  }
  return remoteAddress ?? 'unknown';
}

/** The quota key never stores the raw address. */
export function visitorKey(address: string): string {
  return createHash('sha256').update(address).digest('hex');
}

// The quota of /api/generate uses createQuota through the shared rate limiter
// of src/server/access.ts, with the limits of the runtime settings (/admin).
