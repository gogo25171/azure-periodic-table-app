/* tests/rest-api.test.mjs
 *
 * The read-only REST API (/api/v1): the real route handlers called with
 * Request objects, the access modes and rate limit applied to them, the call
 * log, the MCP route under the same protection, and the consistency of the
 * OpenAPI document with the route files on disk.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

delete process.env.DATA_DIR;
delete process.env.API_TOKENS;
delete process.env.NEXT_PUBLIC_ENABLE_MCP;
delete process.env.CLIENT_IP_HEADER;
delete process.env.CHAT_CLIENT_IP_HEADER;
process.env.NEXT_PUBLIC_SITE_URL = 'https://tables.example/';

const load = (...parts) => loadTsModule(path.join(ROOT, 'src', ...parts));
const { openApiDocument, restRoutes, restHandler } = load('server', 'rest-api.ts');
const { settingsStore } = load('server', 'settings.ts');
const { tokenStore } = load('server', 'tokens.ts');
const { callLog } = load('server', 'call-log.ts');
const { resetProcessSingleton } = load('server', 'singleton.ts');
const { providerIds } = load('lib', 'catalog.ts');

const API_DIR = path.join(ROOT, 'src', 'app', 'api', 'v1');

/** Every route.ts below src/app/api/v1, as its OpenAPI path (`[id]` -> `{id}`). */
function routeFiles(dir = API_DIR, prefix = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const segment = entry.name.replace(/^\[(.+)\]$/, '{$1}');
      return routeFiles(full, `${prefix}/${segment}`);
    }
    return entry.name === 'route.ts' ? [{ path: prefix, file: full }] : [];
  });
}

const files = routeFiles();
const handlers = Object.fromEntries(files.map(({ path: route, file }) => [route, loadTsModule(file).GET]));

function resetServer(patch = { api: { enabled: true } }) {
  for (const key of ['settings', 'tokens', 'rate-limiter', 'call-log']) resetProcessSingleton(key);
  const result = settingsStore().update(patch);
  assert.equal(result.ok, true);
}

let address = 0;
function get(route, query = '', headers = {}) {
  address += 1;
  const request = new Request(`http://localhost:3000/api/v1${route}${query}`, {
    headers: { 'x-forwarded-for': `10.2.${address >> 8}.${address & 255}`, ...headers },
  });
  return request;
}

async function call(route, { query = '', headers = {}, params } = {}) {
  const template = params ? route.replace(/[^/]+$/, '{id}') : route;
  const handler = handlers[template];
  assert.ok(handler, `no route file for ${template}`);
  const response = await handler(get(route, query, headers), params ? { params: Promise.resolve(params) } : undefined);
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
}

test('every route file has a registry entry and every entry a route file', () => {
  const registry = Object.values(restRoutes).map((route) => route.path).sort();
  assert.deepEqual(files.map((file) => file.path).sort(), registry);
});

test('every route file exports GET = restHandler(<its registry name>) and nothing else', () => {
  for (const { path: route, file } of files) {
    const source = fs.readFileSync(file, 'utf8');
    const entry = Object.values(restRoutes).find((candidate) => candidate.path === route);
    assert.match(source, new RegExp(`export const GET = restHandler\\('${entry.name}'\\);`), file);
    assert.match(source, /export const runtime = 'nodejs';/, `${file} reads files, it needs Node`);
    assert.match(source, /export const dynamic = 'force-dynamic';/, `${file} depends on runtime settings`);
    assert.ok(!/export const (POST|PUT|PATCH|DELETE)/.test(source), `${file} is read-only`);
  }
});

test('the registry keys are the route names (operationId)', () => {
  for (const [key, route] of Object.entries(restRoutes)) assert.equal(route.name, key);
});

test('OpenAPI: one GET operation per route, unique operationIds, every $ref defined', () => {
  const document = openApiDocument('https://tables.example');
  assert.equal(document.openapi, '3.1.0');
  assert.deepEqual(document.servers, [{ url: 'https://tables.example/api/v1' }]);
  assert.deepEqual(Object.keys(document.paths).sort(), files.map((file) => file.path).sort());
  const ids = Object.values(document.paths).map((item) => {
    assert.deepEqual(Object.keys(item), ['get']);
    return item.get.operationId;
  });
  assert.equal(new Set(ids).size, ids.length);
  const refs = JSON.stringify(document).match(/#\/components\/schemas\/\w+/g) ?? [];
  for (const ref of refs) {
    assert.ok(document.components.schemas[ref.split('/').pop()], `undefined ${ref}`);
  }
});

test('OpenAPI: path parameters match the {placeholders} of each path', () => {
  const document = openApiDocument('https://tables.example');
  for (const [route, item] of Object.entries(document.paths)) {
    const placeholders = [...route.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    const declared = item.get.parameters.filter((p) => p.in === 'path').map((p) => p.name).sort();
    assert.deepEqual(declared, placeholders, route);
    for (const parameter of item.get.parameters.filter((p) => p.in === 'path')) assert.equal(parameter.required, true);
  }
});

test('OpenAPI: query parameters describe the real validation', () => {
  const { parameters } = openApiDocument('https://tables.example').paths['/resources'].get;
  const byName = Object.fromEntries(parameters.map((parameter) => [parameter.name, parameter]));
  assert.deepEqual(Object.keys(byName).sort(), ['limit', 'offset', 'provider', 'q']);
  assert.deepEqual(byName.provider.schema.enum, providerIds);
  assert.equal(byName.limit.schema.maximum, 100);
  assert.equal(byName.limit.required, false);
  assert.ok(byName.q.description);
  const example = openApiDocument('x').paths['/resources/{id}'].get.parameters.find((p) => p.name === 'example');
  assert.deepEqual(example.schema.enum, ['terraform', 'bicep', 'arm']);
});

test('OpenAPI: error statuses and security follow the access mode', () => {
  const publicDoc = openApiDocument('x', 'public');
  const tokenDoc = openApiDocument('x', 'token');
  assert.deepEqual(publicDoc.security, [{}, { bearerToken: [] }]);
  assert.deepEqual(tokenDoc.security, [{ bearerToken: [] }]);
  const openapi = tokenDoc.paths['/openapi.json'].get;
  assert.deepEqual(openapi.security, [], 'the description itself needs no token');
  assert.equal(openapi.responses['401'], undefined);
  const lookup = tokenDoc.paths['/resources/{id}'].get.responses;
  for (const status of ['200', '400', '401', '404', '429', '500']) assert.ok(lookup[status], status);
});

test('off by default: every route answers 404', async () => {
  resetServer({});
  for (const { path: route } of files) {
    const { status, body } = await call(route.replace('{id}', 'storage-account'), route.includes('{id}') ? { params: { id: 'storage-account' } } : {});
    assert.equal(status, 404, route);
    assert.equal(body.error.code, 'not_found');
  }
  assert.equal(callLog().recent().length, 0, 'a disabled API logs nothing');
});

test('GET /providers lists every provider with its resource count', async () => {
  resetServer();
  const { status, headers, body } = await call('/providers');
  assert.equal(status, 200);
  assert.match(headers.get('content-type'), /^application\/json/);
  assert.deepEqual(body.providers.map((provider) => provider.id), providerIds);
  assert.ok(body.providers.every((provider) => provider.resources > 0 && provider.name));
});

test('GET /resources searches and paginates', async () => {
  resetServer();
  const { body } = await call('/resources', { query: '?q=Storage%20account&provider=azure&limit=3' });
  assert.equal(body.limit, 3);
  assert.equal(body.offset, 0);
  assert.ok(body.total >= 1);
  assert.equal(body.resources[0].id, 'storage-account');
  assert.equal(body.resources[0].url, 'https://tables.example/resource/storage-account');
  assert.ok(body.resources.length <= 3);

  const all = await call('/resources', { query: '?provider=aws&limit=5' });
  const next = await call('/resources', { query: '?provider=aws&limit=5&offset=5' });
  assert.equal(all.body.resources.length, 5);
  assert.equal(all.body.total, next.body.total);
  assert.notEqual(all.body.resources[0].id, next.body.resources[0].id);
  assert.ok(all.body.resources.every((resource) => resource.provider === 'AWS'));
});

test('GET /resources refuses invalid parameters with 400', async () => {
  resetServer();
  for (const query of ['?limit=0', '?limit=101', '?limit=abc', '?offset=-1', '?provider=ibm', `?q=${'x'.repeat(201)}`]) {
    const { status, body } = await call('/resources', { query });
    assert.equal(status, 400, query);
    assert.equal(body.error.code, 'invalid_request');
  }
});

test('GET /resources/{id} returns the resource, with an example on request', async () => {
  resetServer();
  const { status, body } = await call('/resources/storage-account', { query: '?example=terraform', params: { id: 'storage-account' } });
  assert.equal(status, 200);
  assert.equal(body.id, 'storage-account');
  assert.equal(body.provider, 'Azure');
  assert.equal(body.resourceType, 'Microsoft.Storage/storageAccounts');
  assert.ok(body.naming.abbreviation);
  assert.equal(body.example.format, 'terraform');
  assert.match(body.example.code, /azurerm_storage_account/);
  const bare = await call('/resources/storage-account', { params: { id: 'storage-account' } });
  assert.equal(bare.body.example, undefined);
});

test('GET /resources/{id}: unknown id 404, invalid query 400', async () => {
  resetServer();
  const missing = await call('/resources/nope', { params: { id: 'does-not-exist' } });
  assert.equal(missing.status, 404);
  assert.match(missing.body.error.message, /does-not-exist/);
  const invalid = await call('/resources/storage-account', { query: '?example=pulumi', params: { id: 'storage-account' } });
  assert.equal(invalid.status, 400);
  const tooLong = await call('/resources/x', { params: { id: 'x'.repeat(151) } });
  assert.equal(tooLong.status, 400);
});

test('GET /openapi.json serves the document for the current mode', async () => {
  resetServer({ api: { enabled: true, access: 'token' } });
  const { status, body } = await call('/openapi.json');
  assert.equal(status, 200, 'readable without a token in token mode');
  assert.deepEqual(body.security, [{ bearerToken: [] }]);
  assert.equal(body.servers[0].url, 'https://tables.example/api/v1');
});

test('token mode: 401 without a valid token, 200 with one, 401 once revoked', async () => {
  resetServer({ api: { enabled: true, access: 'token' } });
  const denied = await call('/providers');
  assert.equal(denied.status, 401);
  assert.match(denied.headers.get('www-authenticate'), /^Bearer/);
  assert.equal((await call('/providers', { headers: { authorization: 'Bearer wrong' } })).status, 401);

  const { secret } = tokenStore().create('ci');
  const allowed = await call('/providers', { headers: { authorization: `Bearer ${secret}` } });
  assert.equal(allowed.status, 200);

  tokenStore().revoke('ci');
  assert.equal((await call('/providers', { headers: { authorization: `Bearer ${secret}` } })).status, 401);
});

test('token mode: API_TOKENS tokens work too', async () => {
  process.env.API_TOKENS = 'ops:an-environment-secret-123';
  resetServer({ api: { enabled: true, access: 'token' } });
  const { status } = await call('/providers', { headers: { authorization: 'Bearer an-environment-secret-123' } });
  assert.equal(status, 200);
  delete process.env.API_TOKENS;
});

test('rate limit: 429 with Retry-After once the budget of a client is spent', async () => {
  resetServer({ api: { enabled: true, rateLimit: { perMinute: 2 } } });
  const headers = { 'x-forwarded-for': '203.0.113.50' };
  assert.equal((await call('/providers', { headers })).status, 200);
  assert.equal((await call('/providers', { headers })).status, 200);
  const limited = await call('/providers', { headers });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  assert.equal(limited.body.error.code, 'rate_limited');
  assert.equal((await call('/providers', { headers: { 'x-forwarded-for': '203.0.113.51' } })).status, 200);
});

test('call log: every answered call, with token name, status and anonymised address', async () => {
  resetServer({ api: { enabled: true } });
  const { secret } = tokenStore().create('reporter');
  await call('/providers', { headers: { authorization: `Bearer ${secret}`, 'user-agent': 'test-client/1.0', 'x-forwarded-for': '198.51.100.9' } });
  await call('/resources/x', { params: { id: 'does-not-exist' } });
  const [missing, providers] = callLog().recent();
  assert.equal(providers.surface, 'api');
  assert.equal(providers.name, 'listProviders');
  assert.equal(providers.token, 'reporter');
  assert.equal(providers.client, 'test-client/1.0');
  assert.equal(providers.status, 200);
  assert.equal(providers.ok, true);
  assert.match(providers.ip, /^[0-9a-f]{16}$/);
  assert.equal(missing.name, 'getResource');
  assert.equal(missing.status, 404);
  assert.equal(missing.ok, false);
  const text = JSON.stringify(callLog().recent());
  assert.ok(!text.includes(secret) && !text.includes('198.51.100.9'));
  const counter = callLog().counters().find((entry) => entry.name === 'listProviders');
  assert.equal(counter.calls, 1);
});

test('an unexpected handler error is a logged 500 without details', async () => {
  resetServer();
  const original = restRoutes.listProviders.handle;
  restRoutes.listProviders.handle = () => {
    throw new Error('boom: internal detail');
  };
  try {
    const response = await restHandler('listProviders')(get('/providers'));
    assert.equal(response.status, 500);
    const body = await response.json();
    assert.deepEqual(body, { error: { code: 'internal_error', message: 'Internal error.' } });
    assert.equal(callLog().recent()[0].status, 500);
  } finally {
    restRoutes.listProviders.handle = original;
  }
});

test('MCP route: off answers 404, token mode 401, a token lets the agent in', async () => {
  const { POST } = load('app', 'api', 'mcp', 'route.ts');
  const rpc = (headers = {}) =>
    POST(
      new Request('http://localhost:3000/api/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      })
    );
  resetServer({});
  assert.equal((await rpc()).status, 404);
  resetServer({ mcp: { enabled: true, access: 'token' } });
  assert.equal((await rpc()).status, 401);
  const { secret } = tokenStore().create('agent');
  const response = await rpc({ authorization: `Bearer ${secret}` });
  assert.equal(response.status, 200);
  const { result } = await response.json();
  assert.ok(result.tools.length >= 2);
  const refused = callLog().recent().find((entry) => entry.status === 401);
  assert.equal(refused.surface, 'mcp');
});

test('MCP route: tool calls are logged with the tool name and token', async () => {
  const { POST } = load('app', 'api', 'mcp', 'route.ts');
  resetServer({ mcp: { enabled: true } });
  const { secret } = tokenStore().create('agent');
  const response = await POST(
    new Request('http://localhost:3000/api/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${secret}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_resource', arguments: { id: 'storage-account' } } }),
    })
  );
  assert.equal(response.status, 200);
  await response.text();
  const entry = callLog().recent().find((item) => item.kind === 'call' && item.name === 'get_resource');
  assert.ok(entry, 'the tool call is in the log');
  assert.equal(entry.surface, 'mcp');
  assert.equal(entry.token, 'agent');
  assert.equal(entry.ok, true);
});

test('MCP route: the per-client rate limit applies', async () => {
  const { POST } = load('app', 'api', 'mcp', 'route.ts');
  resetServer({ mcp: { enabled: true, rateLimit: { perMinute: 1 } } });
  const rpc = () =>
    POST(
      new Request('http://localhost:3000/api/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-forwarded-for': '192.0.2.77' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' }),
      })
    );
  assert.equal((await rpc()).status, 200);
  assert.equal((await rpc()).status, 429);
});
