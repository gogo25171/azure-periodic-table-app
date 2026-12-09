/* src/server/rest-api.ts */

import { z } from 'zod';
import { CLOUDS, providerIds } from '@/lib/catalog';
import { logger } from '@/lib/logger';
import { mcpSiteUrl } from '@/lib/mcp-config';
import { errorResponse, jsonResponse, protect, type AccessMode } from './access';
import { callLog } from './call-log';
import { EXAMPLE_FORMATS } from './catalog-example';
import { listProviders, resourceDetail, searchResources } from './catalog-views';

/**
 * Read-only REST API over the catalog (`/api/v1/*`), described by an OpenAPI
 * 3.1 document generated from the same registry.
 *
 * Each entry of `restRoutes` declares its path, its zod schemas for the path
 * and query parameters, the JSON schema of its answer and its handler. The
 * Next route file only says `export const GET = restHandler('<name>')`, so
 * every route goes through the same switch, access mode, rate limit, error
 * format and call log. Adding a route is one entry here plus a one-line
 * route file (see docs/contributing/api-extensions.md).
 */

export class RestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

type JsonSchema = Record<string, unknown>;

export type RestInput<P, Q> = {
  params: P;
  query: Q;
  siteUrl: string;
  /** Effective access mode of the API: `public` or `token`. */
  mode: AccessMode;
  request: Request;
};

export type RestRoute<P = Record<string, unknown>, Q = Record<string, unknown>> = {
  /** operationId in the OpenAPI document, and name in the call log. */
  name: string;
  /** OpenAPI path below /api/v1, e.g. `/resources/{id}`. */
  path: string;
  summary: string;
  description?: string;
  /** Readable without a token in token mode (still rate limited). */
  public?: boolean;
  params?: z.ZodType<P>;
  query?: z.ZodType<Q>;
  /** JSON schema of the 200 answer. */
  response: JsonSchema;
  /** Extra documented error statuses, e.g. 404 for a lookup. */
  errors?: number[];
  handle: (input: RestInput<P, Q>) => unknown | Promise<unknown>;
};

/** Keeps the parameter types of each route while storing them in one record. */
export function defineRoute<P, Q>(route: RestRoute<P, Q>): RestRoute {
  return route as unknown as RestRoute;
}

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

const providerParam = z
  .enum(providerIds as [string, ...string[]])
  .optional()
  .describe('Restrict to one provider id (see /providers).');

const idParams = z.object({
  id: z.string().min(1).max(150).describe('Catalog id, from /resources.'),
});

export const restRoutes = {
  listProviders: defineRoute({
    name: 'listProviders',
    path: '/providers',
    summary: 'List the cloud providers of the catalog',
    response: {
      type: 'object',
      required: ['providers'],
      properties: { providers: { type: 'array', items: ref('Provider') } },
    },
    handle: () => ({ providers: listProviders() }),
  }),

  searchResources: defineRoute({
    name: 'searchResources',
    path: '/resources',
    summary: 'Search the resources',
    description:
      'Ranks the resources matching `q`: an exact match on id, name, abbreviation, resource type or category first, then a partial match, then every word found somewhere. Without `q`, lists the catalog in display order.',
    query: z.object({
      q: z.string().trim().max(200).optional().describe('Product name, abbreviation, category or resource type.'),
      provider: providerParam,
      limit: z.coerce.number().int().min(1).max(100).default(20).describe('Results per page.'),
      offset: z.coerce.number().int().min(0).max(10_000).default(0).describe('Results to skip.'),
    }),
    response: ref('ResourceList'),
    handle: ({ query, siteUrl }) => {
      const { total, matches } = searchResources(
        { query: query.q, provider: query.provider, limit: query.limit, offset: query.offset },
        siteUrl
      );
      return { total, offset: query.offset, limit: query.limit, resources: matches };
    },
  }),

  getResource: defineRoute({
    name: 'getResource',
    path: '/resources/{id}',
    summary: 'Read one resource',
    description:
      'Description, documentation and pricing links, naming rules, resource type, Terraform resource, lifecycle and, for Azure, the private endpoint DNS zones. With `example`, the code snippet in that format (Bicep and ARM exist for Azure only).',
    params: idParams,
    query: z.object({
      cloud: z.enum(CLOUDS).optional().describe('Azure cloud of the private endpoint DNS zones. Omit for all.'),
      example: z.enum(EXAMPLE_FORMATS).optional().describe('Code example to include.'),
    }),
    response: ref('Resource'),
    errors: [404],
    handle: async ({ params, query, siteUrl }) => {
      const detail = await resourceDetail(params.id, query, siteUrl);
      if (!detail) throw new RestError(404, 'not_found', `Unknown resource id "${params.id}".`);
      return detail;
    },
  }),

  openApi: defineRoute({
    name: 'openApi',
    path: '/openapi.json',
    summary: 'This OpenAPI description',
    public: true,
    response: { type: 'object', description: 'OpenAPI 3.1 document.' },
    handle: ({ siteUrl, mode }) => openApiDocument(siteUrl, mode),
  }),

  // EXTENSION POINT (prices). Once the pricing workstream (src/lib/pricing.ts,
  // /api/pricing/[id] and its server cache) is merged, add:
  //   getResourcePrice: defineRoute({
  //     name: 'getResourcePrice', path: '/resources/{id}/price', params: idParams,
  //     query: z.object({ region: z.string().max(40).optional() }),
  //     response: ref('Price'), errors: [404],
  //     handle: async ({ params, query }) => {
  //       const price = await <pricing lookup>(params.id, query);
  //       if (!price) throw new RestError(404, 'not_found', `No price for "${params.id}".`);
  //       return price;
  //     },
  //   }),
  // a `Price` entry in `schemas` below, and the route file
  // src/app/api/v1/resources/[id]/price/route.ts with
  // `export const GET = restHandler('getResourcePrice');`. The OpenAPI document,
  // the access mode, the rate limit, the call log and tests/rest-api.test.mjs
  // (route files <-> registry) pick it up. See docs/contributing/api-extensions.md.
} satisfies Record<string, RestRoute>;

export type RestRouteName = keyof typeof restRoutes;

const schemas: Record<string, JsonSchema> = {
  Provider: {
    type: 'object',
    required: ['id', 'name', 'resources'],
    properties: {
      id: { type: 'string', examples: ['azure'] },
      name: { type: 'string', examples: ['Azure'] },
      resources: { type: 'integer', description: 'Number of resources.' },
    },
  },
  ResourceSummary: {
    type: 'object',
    required: ['id', 'name', 'provider', 'category', 'url'],
    properties: {
      id: { type: 'string' },
      name: { type: 'string' },
      provider: { type: 'string', description: 'Display name of the provider.' },
      category: { type: 'string' },
      abbreviation: { type: 'string' },
      url: { type: 'string', format: 'uri', description: 'Resource page on the site.' },
    },
  },
  ResourceList: {
    type: 'object',
    required: ['total', 'offset', 'limit', 'resources'],
    properties: {
      total: { type: 'integer', description: 'Number of matches, all pages included.' },
      offset: { type: 'integer' },
      limit: { type: 'integer' },
      resources: { type: 'array', items: ref('ResourceSummary') },
    },
  },
  Resource: {
    type: 'object',
    required: ['id', 'name', 'provider', 'category', 'url', 'naming', 'terraform'],
    properties: {
      id: { type: 'string' },
      name: { type: 'string' },
      provider: { type: 'string' },
      category: { type: 'string' },
      description: { type: 'string' },
      url: { type: 'string', format: 'uri' },
      documentation: { type: 'string', format: 'uri' },
      pricing: { type: 'string', format: 'uri', description: 'Official pricing page.' },
      lifecycle: { type: 'string' },
      resourceType: { type: 'string', description: 'Azure resource type, e.g. Microsoft.Storage/storageAccounts.' },
      terraform: {
        type: 'object',
        properties: { resource: { type: 'string' }, documentation: { type: 'string', format: 'uri' } },
      },
      naming: {
        type: 'object',
        properties: {
          abbreviation: { type: 'string' },
          length: { type: 'string' },
          restrictions: { type: 'string' },
          scope: { type: 'string' },
          source: {},
        },
      },
      privateEndpoints: { type: 'object', description: 'Azure only: subresources and DNS zones per cloud.' },
      example: {
        type: 'object',
        properties: {
          format: { type: 'string', enum: [...EXAMPLE_FORMATS] },
          code: { type: ['string', 'null'] },
          note: { type: 'string' },
        },
      },
    },
  },
  Error: {
    type: 'object',
    required: ['error'],
    properties: {
      error: {
        type: 'object',
        required: ['code', 'message'],
        properties: {
          code: {
            type: 'string',
            examples: ['invalid_request', 'unauthorized', 'not_found', 'rate_limited', 'internal_error'],
          },
          message: { type: 'string' },
        },
      },
    },
  },
};

const ERROR_TEXT: Record<number, string> = {
  400: 'Invalid parameters.',
  401: 'Token mode: missing or unknown token.',
  404: 'Not found (also every route while the API is off).',
  429: 'Rate limit reached; see the Retry-After header.',
  500: 'Internal error.',
};

/** JSON schema of one zod field, for an OpenAPI parameter. */
function fieldSchema(field: z.ZodType): JsonSchema {
  try {
    const schema = { ...(z.toJSONSchema(field, { io: 'input', unrepresentable: 'any' }) as JsonSchema) };
    delete schema.$schema;
    return schema;
  } catch {
    return { type: 'string' };
  }
}

function parameters(where: 'path' | 'query', schema: z.ZodType | undefined) {
  if (!(schema instanceof z.ZodObject)) return [];
  return Object.entries(schema.shape as Record<string, z.ZodType>).map(([name, field]) => {
    const { description, ...rest } = fieldSchema(field);
    return {
      name,
      in: where,
      required: where === 'path' || !field.safeParse(undefined).success,
      ...(description !== undefined && { description }),
      schema: rest,
    };
  });
}

/**
 * OpenAPI 3.1 description of every route of the registry. In token mode the
 * Bearer token is required; in public mode it is optional (it then only names
 * the caller and gives it its own rate limit).
 */
export function openApiDocument(siteUrl: string, mode: AccessMode = 'public') {
  const paths: Record<string, unknown> = {};
  for (const route of Object.values(restRoutes) as RestRoute[]) {
    const statuses = [
      ...(route.params || route.query ? [400] : []),
      ...(route.public ? [] : [401]),
      ...(route.errors ?? []),
      404,
      429,
      500,
    ];
    const errors = Object.fromEntries(
      [...new Set(statuses)].sort().map((status) => [
        String(status),
        {
          description: ERROR_TEXT[status] ?? 'Error.',
          content: { 'application/json': { schema: ref('Error') } },
        },
      ])
    );
    paths[route.path] = {
      get: {
        operationId: route.name,
        summary: route.summary,
        ...(route.description && { description: route.description }),
        ...(route.public && { security: [] }),
        parameters: [...parameters('path', route.params), ...parameters('query', route.query)],
        responses: {
          200: { description: 'OK', content: { 'application/json': { schema: route.response } } },
          ...errors,
        },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Cloud Periodic Table API',
      version: '1.0.0',
      description:
        'Read-only access to the cloud resource catalog: naming rules, resource types, Terraform resources, Azure private endpoint DNS zones and code examples. Depending on the configuration, a Bearer token is required; every client is rate limited.',
    },
    servers: [{ url: `${siteUrl}/api/v1` }],
    // Public mode needs nothing, token mode the Bearer token.
    security: mode === 'token' ? [{ bearerToken: [] }] : [{}, { bearerToken: [] }],
    components: {
      securitySchemes: { bearerToken: { type: 'http', scheme: 'bearer' } },
      schemas,
    },
    paths,
  };
}

function issuesOf(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join('.') || 'parameters'}: ${issue.message}`).join('; ');
}

function parse<T>(schema: z.ZodType<T> | undefined, value: Record<string, unknown>): T {
  if (!schema) return {} as T;
  const result = schema.safeParse(value);
  if (!result.success) throw new RestError(400, 'invalid_request', issuesOf(result.error));
  return result.data;
}

/** Second argument Next passes to a route handler (`{}` params for a static path). */
export type RouteContext = { params: Promise<Record<string, string>> };

/** Next route handler of a registry entry: protection, parsing, answer and log. */
export function restHandler(name: RestRouteName) {
  // `context` is always given by Next; tests may omit it for static paths.
  return async function handler(request: Request, context: RouteContext): Promise<Response> {
    const route: RestRoute = restRoutes[name];
    const started = Date.now();
    const access = protect(request, 'api', { name: route.name, requireToken: !route.public });
    if (!access.allowed) return access.response;

    let response: Response;
    try {
      const url = new URL(request.url);
      const params = parse(route.params, (await context?.params) ?? {});
      const query = parse(route.query, Object.fromEntries(url.searchParams));
      const body = await route.handle({ params, query, siteUrl: mcpSiteUrl(request), mode: access.mode, request });
      response = jsonResponse(body);
    } catch (error) {
      if (error instanceof RestError) {
        response = errorResponse(error.status, error.code, error.message);
      } else {
        logger.error('api', `${route.name} failed`, error);
        response = errorResponse(500, 'internal_error', 'Internal error.');
      }
    }
    callLog().record({
      surface: 'api',
      name: route.name,
      client: access.client,
      token: access.token,
      ip: access.ip,
      status: response.status,
      ok: response.ok,
      durationMs: Date.now() - started,
    });
    return response;
  };
}
