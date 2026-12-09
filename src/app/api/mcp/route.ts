/* src/app/api/mcp/route.ts */

import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { UsageEvent } from '@/lib/analytics';
import { createCatalogServer } from '@/server/catalog-mcp';
import { mcpSiteUrl } from '@/lib/mcp-config';
import { protect } from '@/server/access';
import { callLog, cleanLabel } from '@/server/call-log';
import { eventHostname, recordUsageAfterResponse, type UsageRecord } from '@/server/usage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 64 * 1024;

/**
 * MCP endpoint over Streamable HTTP, stateless (no session) and read-only.
 * Only POST is exported, so Next answers 405 to the GET stream and DELETE
 * session requests a stateless server does not support.
 *
 * The switch, access mode and rate limit come from the runtime settings
 * (/admin); every tool call is written to the call log.
 */
export async function POST(request: Request) {
  const started = Date.now();
  // Off: 404. Browsers always send Origin, so pages of other sites are
  // refused (403); command-line agents send none. Then token and rate limit.
  const access = protect(request, 'mcp', { name: 'request', checkOrigin: true });
  if (!access.allowed) return access.response;

  const log = callLog();
  const caller = { client: access.client, token: access.token, ip: access.ip };
  let logged = 0;
  const siteUrl = mcpSiteUrl(request);
  const usage: UsageRecord[] = [];
  const server = createCatalogServer({
    siteUrl,
    onLookup: (tool) => usage.push({ name: UsageEvent.mcpLookup, data: { tool } }),
    onCall: ({ tool, ok, durationMs }) => {
      logged += 1;
      log.record({ surface: 'mcp', name: tool, ...caller, status: 200, ok, durationMs });
    },
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: MAX_BODY_BYTES,
  });
  try {
    await server.connect(transport);
    // With JSON responses the transport resolves once every answer is ready,
    // so closing the per-request server afterwards is safe.
    const response = await transport.handleRequest(request);
    // Stateless: only the request carrying `initialize` knows the client, and
    // every connection sends exactly one, so it counts the connections.
    const client = server.server.getClientVersion();
    if (client) {
      const name = client.name.slice(0, 64);
      usage.push({ name: UsageEvent.mcpConnected, data: { client: name } });
      logged += 1;
      log.record({
        surface: 'mcp',
        name: 'initialize',
        ...caller,
        client: cleanLabel(`${name} ${client.version ?? ''}`),
        status: response.status,
        ok: response.ok,
        durationMs: Date.now() - started,
      });
    }
    // A request refused by the transport (oversized or malformed body).
    if (!logged && response.status >= 400) {
      log.record({
        surface: 'mcp',
        name: 'request',
        ...caller,
        status: response.status,
        ok: false,
        durationMs: Date.now() - started,
      });
    }
    recordUsageAfterResponse(usage, {
      hostname: eventHostname(siteUrl, request.headers.get('host') ?? undefined),
      url: new URL(request.url).pathname,
    });
    return response;
  } finally {
    await server.close();
  }
}
