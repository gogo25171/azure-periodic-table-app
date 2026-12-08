/* src/app/api/mcp/route.ts */

import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createCatalogServer } from '@/server/catalog-mcp';
import { isAllowedOrigin, mcpConfig, mcpSiteUrl } from '@/lib/mcp-config';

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

  const server = createCatalogServer({ siteUrl: mcpSiteUrl(request) });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: MAX_BODY_BYTES,
  });
  try {
    await server.connect(transport);
    // With JSON responses the transport resolves once every answer is ready,
    // so closing the per-request server afterwards is safe.
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
