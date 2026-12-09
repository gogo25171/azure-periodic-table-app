/* src/server/catalog-mcp.ts */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod/v4';
import { CLOUDS, providerIds, providerName } from '@/lib/catalog';
import { EXAMPLE_FORMATS } from './catalog-example';
import { resourceDetail, searchResources } from './catalog-views';

/** Name of a registered tool (see `catalogTools`). */
export type CatalogTool = string;

/** Outcome of one tool call, for the call log. */
export type ToolCall = { tool: CatalogTool; ok: boolean; durationMs: number };

export type CatalogServerOptions = {
  /** Public address of the site, without trailing slash (resource links). */
  siteUrl: string;
  /** Called after each successful tool call, e.g. to record usage. */
  onLookup?: (tool: CatalogTool) => void;
  /** Called after every tool call that reached its handler, failed or not. */
  onCall?: (call: ToolCall) => void;
};

const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export function toolResult(data: Record<string, unknown>): CallToolResult {
  return {
    structuredContent: data,
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
  };
}

export function toolError(text: string): CallToolResult {
  return { isError: true, content: [{ type: 'text' as const, text }] };
}

const providerList = providerIds.map(providerName).join(', ');

export type ToolContext = { siteUrl: string };

/**
 * A read-only tool of the catalog server. `inputSchema` is a zod raw shape,
 * as `McpServer.registerTool` expects; `run` receives the parsed arguments.
 */
export type CatalogToolDefinition = {
  name: CatalogTool;
  title: string;
  description: string;
  inputSchema: z.ZodRawShape;
  // The arguments are validated against inputSchema by the SDK first.
  run: (args: any, context: ToolContext) => Promise<CallToolResult> | CallToolResult;
};

/**
 * Registry of the MCP tools. Each one goes through the same route, access
 * check, rate limit and call log (see /api/mcp): adding a tool is one entry
 * here, plus its line in docs/features/mcp.md.
 */
export const catalogTools: CatalogToolDefinition[] = [
  {
    name: 'search_resources',
    title: 'Find a cloud resource',
    description: `Start here for configuration questions about ${providerList} resources: naming rules, abbreviations, Azure private endpoint DNS zones, Terraform, Bicep and ARM examples. Search by resource name, abbreviation, category, Azure resource type or Terraform resource type, then pass the matching id to get_resource.`,
    inputSchema: {
      query: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .describe('Product name, e.g. Azure Files or S3, or a resource type. Omit the surrounding question.'),
      provider: z
        .enum(providerIds as [string, ...string[]])
        .optional()
        .describe('Restrict the search to one provider.'),
      limit: z.number().int().min(1).max(30).default(10),
    },
    run: ({ query, provider, limit }, { siteUrl }) =>
      toolResult(searchResources({ query, provider, limit }, siteUrl)),
  },
  {
    name: 'get_resource',
    title: 'Look up a cloud resource',
    description:
      'Returns the catalog entry of a resource: description, documentation, naming rules (abbreviation, length, allowed characters, scope), resource type, Terraform resource, lifecycle and, for Azure, private endpoint subresources and DNS zones per cloud. Can also return a Terraform, Bicep or ARM code example. Missing DNS records alone do not mean Private Link is unsupported.',
    inputSchema: {
      id: z.string().min(1).max(150),
      cloud: z
        .enum(CLOUDS)
        .optional()
        .describe('Azure cloud for the private endpoint DNS zones. Omit for all.'),
      example: z
        .enum(EXAMPLE_FORMATS)
        .optional()
        .describe('Request the example code in one format (Bicep and ARM exist for Azure only). Omit for metadata only.'),
    },
    run: async ({ id, cloud, example }, { siteUrl }) => {
      const detail = await resourceDetail(id, { cloud, example }, siteUrl);
      return detail
        ? toolResult(detail)
        : toolError('Unknown catalog id. Use search_resources to find a resource.');
    },
  },
  // EXTENSION POINT (prices). Once the pricing workstream is merged, add a
  // `get_price` entry here: inputSchema `{ id, region? }`, and a `run` that
  // calls the same server-side lookup as the REST route `getResourcePrice`
  // (src/server/rest-api.ts), so both answer the same JSON. It inherits the
  // switch, access mode, rate limit and call log of /api/mcp. Update the tool
  // list asserted in tests/mcp.test.mjs and docs/features/mcp.md.
];

/**
 * Builds a stateless MCP server exposing the registered read-only tools. A
 * new instance is created per HTTP request (see /api/mcp).
 */
export function createCatalogServer({ siteUrl, onLookup, onCall }: CatalogServerOptions) {
  const server = new McpServer(
    { name: 'cloud-periodic-table', title: 'Cloud Periodic Table', version: '1.0.0' },
    {
      instructions: `Cloud resource reference for humans and coding agents, covering ${providerList}. For a question about a cloud service, search by product name, then read the matching resource. The catalog covers naming rules and abbreviations, resource types, Terraform resources, Azure Private Link DNS zones, lifecycle notices and infrastructure code examples (Terraform for every provider, Bicep and ARM for Azure). Follow the documentation links when coverage is missing or live availability matters.`,
    }
  );

  for (const tool of catalogTools) {
    server.registerTool(
      tool.name,
      { title: tool.title, description: tool.description, annotations, inputSchema: tool.inputSchema },
      async (args: unknown) => {
        const started = Date.now();
        let ok = false;
        try {
          const result = await tool.run(args, { siteUrl });
          ok = !result.isError;
          if (ok) onLookup?.(tool.name);
          return result;
        } finally {
          onCall?.({ tool: tool.name, ok, durationMs: Date.now() - started });
        }
      }
    );
  }

  return server;
}
