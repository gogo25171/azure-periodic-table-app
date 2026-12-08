/* src/lib/mcp-config.ts */

import { envFlag } from '@/config';

/**
 * The MCP server (`POST /api/mcp`) and its "Connect an agent" button are off
 * by default. NEXT_PUBLIC_ENABLE_MCP is inlined at build time, in the browser
 * bundle and in the route alike, so both always agree.
 */
export const mcpConfig = {
  enabled: envFlag(process.env.NEXT_PUBLIC_ENABLE_MCP, false),
};

function firstValue(value: string | null): string | undefined {
  return value?.split(',')[0]?.trim() || undefined;
}

/**
 * Origin the client used to reach the site. Behind Docker port mapping or a
 * reverse proxy, `request.url` carries the address Next listens on (e.g.
 * localhost:3000), so the Host and X-Forwarded-* headers win.
 */
export function requestOrigin(request: Request): string {
  const url = new URL(request.url);
  const proto = firstValue(request.headers.get('x-forwarded-proto')) ?? url.protocol.replace(/:$/, '');
  const host =
    firstValue(request.headers.get('x-forwarded-host')) ?? request.headers.get('host') ?? url.host;
  return `${proto}://${host}`;
}

/** Public address of the site used in the resource links returned to agents. */
export function mcpSiteUrl(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  const basePath = (process.env.NEXT_PUBLIC_BASE_PATH || '').replace(/\/+$/, '');
  return requestOrigin(request) + basePath;
}

function originOf(url: string | undefined): string | undefined {
  try {
    return url ? new URL(url).origin : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A request without Origin (command-line agents) is allowed; a browser request
 * must come from a page of the site itself or of NEXT_PUBLIC_SITE_URL.
 */
export function isAllowedOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  return (
    origin === originOf(requestOrigin(request)) ||
    origin === originOf(process.env.NEXT_PUBLIC_SITE_URL?.trim())
  );
}
