/* src/server/usage.ts */

import { after } from 'next/server';
import { analyticsEnabled, umamiConfig, type EventData } from '@/lib/analytics';
import { logger } from '@/lib/logger';
import { getSettings } from './settings';

/**
 * Server-side usage events (MCP calls, chat questions), sent to the Umami
 * instance that serves the tracking script. These requests run no browser
 * script, so the server posts the events itself.
 */

export type UsageRecord = { name: string; data?: EventData };

export type EventContext = { hostname: string; url: string };

/**
 * Umami drops requests whose User-Agent its bot filter (the `isbot` package)
 * recognises, which includes every command-line agent and any bare
 * `name/version` string, so the events carry this one instead. All server
 * events therefore count as a single Umami visitor: read the event counts,
 * not the visitor numbers.
 */
export const SERVER_USER_AGENT = 'Mozilla/5.0 (Linux) CloudPeriodicTable/1.0';

/**
 * Collection endpoint of the Umami instance: `api/send` next to the tracking
 * script, as the tracker itself resolves it (so Umami under a sub-path works).
 */
export function umamiEndpoint(scriptUrl: string): string | undefined {
  try {
    return new URL('api/send', scriptUrl).href;
  } catch {
    return undefined;
  }
}

/** Body of Umami's `POST /api/send` for a custom event. */
export function umamiEvent(websiteId: string, record: UsageRecord, context: EventContext) {
  return {
    type: 'event',
    payload: {
      website: websiteId,
      hostname: context.hostname,
      url: context.url,
      name: record.name,
      ...(record.data && { data: record.data }),
    },
  };
}

/**
 * Host name reported with server events: the one of NEXT_PUBLIC_SITE_URL, so
 * they group with the page views, else the Host header of the request.
 */
export function eventHostname(siteUrl: string | undefined, hostHeader: string | undefined): string {
  try {
    if (siteUrl?.trim()) return new URL(siteUrl.trim()).hostname;
  } catch {
    // Fall through to the request host.
  }
  return hostHeader?.split(':')[0] || 'localhost';
}

/** Sends one event. Never throws: analytics must not break the request it describes. */
export async function sendServerEvent(record: UsageRecord, context: EventContext): Promise<void> {
  const endpoint = umamiEndpoint(umamiConfig.scriptUrl);
  if (!endpoint) return;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': SERVER_USER_AGENT },
      body: JSON.stringify(umamiEvent(umamiConfig.websiteId, record, context)),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) logger.warn('usage', `Umami answered ${response.status} for "${record.name}"`);
  } catch (error) {
    logger.warn('usage', `Could not send "${record.name}" to Umami`, error);
  }
}

/**
 * Umami is configured (build time) and the usage tracking switch of /admin is
 * on (runtime).
 */
export function usageTrackingActive(): boolean {
  return analyticsEnabled && getSettings().usage.enabled;
}

/**
 * Sends the events; the promise never rejects. Pages Router API routes, where
 * `after()` is not supported, call it without awaiting so the response is not
 * delayed. Does nothing while Umami or the usage switch is off.
 */
export async function recordUsage(records: UsageRecord[], context: EventContext): Promise<void> {
  if (records.length === 0 || !usageTrackingActive()) return;
  await Promise.all(records.map((record) => sendServerEvent(record, context)));
}

/**
 * Sends the events once the response has gone out, with `after()`, in App
 * Router route handlers. Outside a request scope (tests) `after()` throws and
 * the events are sent right away instead, without being awaited.
 */
export function recordUsageAfterResponse(records: UsageRecord[], context: EventContext): void {
  if (records.length === 0 || !usageTrackingActive()) return;
  try {
    after(() => recordUsage(records, context));
  } catch {
    void recordUsage(records, context);
  }
}
