/* src/lib/analytics.ts */

/**
 * Optional, self-hosted usage tracking with Umami (https://umami.is): page
 * views through its script, plus a few named events. Off unless both variables
 * are set; they are inlined at build time, in the page and in the API routes.
 */
export const umamiConfig = {
  scriptUrl: process.env.NEXT_PUBLIC_UMAMI_SCRIPT_URL?.trim() ?? '',
  websiteId: process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID?.trim() ?? '',
};

export const analyticsEnabled = Boolean(umamiConfig.scriptUrl && umamiConfig.websiteId);

/** Event names, kept in one place so the Umami dashboard stays consistent. */
export const UsageEvent = {
  /** Browser: the "Connect an agent" dialog was opened. */
  mcpSetupOpened: 'MCP setup opened',
  /** Server: an agent sent `initialize` to /api/mcp (data: client). */
  mcpConnected: 'MCP connected',
  /** Server: a tool call succeeded on /api/mcp (data: tool). */
  mcpLookup: 'MCP lookup',
  /** Server: /api/generate accepted a question and called the AI. */
  chatQuestion: 'Chat question',
  /** Server: /api/generate refused a question with 429. */
  chatQuotaReached: 'Chat quota reached',
} as const;

export type EventData = Record<string, string | number>;

type UmamiWindow = Window & { umami?: { track: (name: string, data?: EventData) => void } };

/** Records a browser event; does nothing while Umami is off or still loading. */
export function trackEvent(name: string, data?: EventData): void {
  if (!analyticsEnabled || typeof window === 'undefined') return;
  (window as UmamiWindow).umami?.track(name, data);
}
