/* src/server/catalog-mcp.ts */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import {
  CLOUDS,
  armType,
  findResource,
  getPrivateEndpoints,
  providerIds,
  providerName,
  searchCatalog,
  terraformResourceType,
} from '@/lib/catalog';
import { EXAMPLE_FORMATS, readExample } from './catalog-example';

export type CatalogTool = 'search_resources' | 'get_resource';

export type CatalogServerOptions = {
  /** Public address of the site, without trailing slash (resource links). */
  siteUrl: string;
  /** Called after each successful tool call, e.g. to record usage. */
  onLookup?: (tool: CatalogTool) => void;
  /** Called when a client completes the handshake (notifications/initialized). */
  onConnected?: () => void;
};

const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

function result(data: Record<string, unknown>) {
  return {
    structuredContent: data,
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
  };
}

const providerList = providerIds.map(providerName).join(', ');

/**
 * Builds a stateless MCP server exposing the catalog through two read-only
 * tools. A new instance is created per HTTP request (see /api/mcp).
 */
export function createCatalogServer({ siteUrl, onLookup, onConnected }: CatalogServerOptions) {
  const page = (id: string) => `${siteUrl}/resource/${encodeURIComponent(id)}`;
  const server = new McpServer(
    { name: 'cloud-periodic-table', title: 'Cloud Periodic Table', version: '1.0.0' },
    {
      instructions: `Cloud resource reference for humans and coding agents, covering ${providerList}. For a question about a cloud service, search by product name, then read the matching resource. The catalog covers naming rules and abbreviations, resource types, Terraform resources, Azure Private Link DNS zones, lifecycle notices and infrastructure code examples (Terraform for every provider, Bicep and ARM for Azure). Follow the documentation links when coverage is missing or live availability matters.`,
    }
  );

  server.registerTool(
    'search_resources',
    {
      title: 'Find a cloud resource',
      description: `Start here for configuration questions about ${providerList} resources: naming rules, abbreviations, Azure private endpoint DNS zones, Terraform, Bicep and ARM examples. Search by resource name, abbreviation, category, Azure resource type or Terraform resource type, then pass the matching id to get_resource.`,
      annotations,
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
    },
    async ({ query, provider, limit }) => {
      const { total, matches } = searchCatalog(query, { provider, limit });
      onLookup?.('search_resources');
      return result({
        total,
        matches: matches.map(({ provider: id, item }) => ({
          id: item.id,
          name: item.name,
          provider: providerName(id),
          category: item.category,
          abbreviation: item.slug,
          url: page(item.id),
        })),
      });
    }
  );

  server.registerTool(
    'get_resource',
    {
      title: 'Look up a cloud resource',
      description:
        'Returns the catalog entry of a resource: description, documentation, naming rules (abbreviation, length, allowed characters, scope), resource type, Terraform resource, lifecycle and, for Azure, private endpoint subresources and DNS zones per cloud. Can also return a Terraform, Bicep or ARM code example. Missing DNS records alone do not mean Private Link is unsupported.',
      annotations,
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
    },
    async ({ id, cloud, example }) => {
      const entry = findResource(id);
      if (!entry) {
        return {
          isError: true,
          content: [
            { type: 'text' as const, text: 'Unknown catalog id. Use search_resources to find a resource.' },
          ],
        };
      }
      const { provider, item } = entry;
      const networking = getPrivateEndpoints(item);
      const clouds = networking?.clouds ?? {};
      const records = cloud ? { [cloud]: clouds[cloud] ?? null } : clouds;
      const retired = /^(Retired|Discontinued)/i.test(item.lifecycle ?? '');
      const exampleCode =
        example && !retired ? await readExample(provider, item, example) : '';
      onLookup?.('get_resource');
      return result({
        id: item.id,
        name: item.name,
        provider: providerName(provider),
        category: item.category,
        description: item.description,
        url: page(item.id),
        documentation: item.learnUrl || undefined,
        pricing: item.pricingReferenceUrl || undefined,
        lifecycle: item.lifecycle,
        resourceType: armType(item) || undefined,
        terraform: {
          resource: terraformResourceType(item) || undefined,
          documentation: item.terraformUrl || undefined,
        },
        naming: {
          abbreviation: item.slug,
          length: item.length,
          restrictions: item.restrictions,
          scope: item.scope,
          source: item.namingSource,
        },
        ...(provider === 'azure' && {
          privateEndpoints: {
            target: networking?.target,
            relatedResource: networking?.related,
            records,
            guidance: networking?.note,
            coverage:
              'An empty mapping means the catalog has no published DNS records for this selection. Consult the service documentation for support.',
            reference: 'https://learn.microsoft.com/en-us/azure/private-link/private-endpoint-dns',
          },
        }),
        ...(example && {
          example: {
            format: example,
            code: exampleCode || null,
            note: retired ? item.lifecycle : item.exampleNote,
          },
        }),
      });
    }
  );

  if (onConnected) server.server.oninitialized = onConnected;

  return server;
}
