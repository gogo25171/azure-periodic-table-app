/* src/app/api/mcp/route.ts */

import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { UsageEvent } from '@/lib/analytics';
import { createCatalogServer } from '@/server/catalog-mcp';
import { isAllowedOrigin, mcpConfig, mcpSiteUrl } from '@/lib/mcp-config';
import { eventHostname, recordUsageAfterResponse, type UsageRecord } from '@/server/usage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 64 * 1024;

/**
 * MCP endpoint over Streamable HTTP, stateless (no session) and read-only.
 * Only POST is exported, so Next answers 405 to the GET stream and DELETE
 * session requests a stateless server does not support.
 */
export async function POST(request: Request) {
  if (!mcpConfig.enabled) return new Response(null, { status: 404 });

  // Browsers always send Origin: refuse pages of other sites.
  // Command-line agents send none.
  if (!isAllowedOrigin(request)) {
    return new Response(null, { status: 403 });
  }

  const siteUrl = mcpSiteUrl(request);
  const usage: UsageRecord[] = [];
  const server = createCatalogServer({
    siteUrl,
    onLookup: (tool) => usage.push({ name: UsageEvent.mcpLookup, data: { tool } }),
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
      usage.push({ name: UsageEvent.mcpConnected, data: { client: client.name.slice(0, 64) } });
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
