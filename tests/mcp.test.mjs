/* tests/mcp.test.mjs
 *
 * Drives the real `POST /api/mcp` handler with Streamable HTTP requests, as a
 * coding agent would: initialize, tools/list, then both tools. The flag and the
 * site URL are read when the modules load, so they are set first.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

process.env.NEXT_PUBLIC_ENABLE_MCP = 'true';
process.env.NEXT_PUBLIC_SITE_URL = 'https://tables.example/';

const { POST } = loadTsModule(path.join(ROOT, 'src', 'app', 'api', 'mcp', 'route.ts'));
const { isAllowedOrigin, mcpSiteUrl, requestOrigin } = loadTsModule(
  path.join(ROOT, 'src', 'lib', 'mcp-config.ts')
);

const ENDPOINT = 'http://localhost:3000/api/mcp';
const HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
};

let nextId = 1;
function rpc(method, params, headers = {}) {
  return POST(
    new Request(ENDPOINT, {
      method: 'POST',
      headers: { ...HEADERS, ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
    })
  );
}

async function call(name, args) {
  const response = await rpc('tools/call', { name, arguments: args });
  assert.equal(response.status, 200);
  const { result } = await response.json();
  return result;
}

test('initialize answers with the server identity and the tools capability', async () => {
  const response = await rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'test', version: '1.0.0' },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('mcp-session-id'), null, 'the server is stateless');
  const { result } = await response.json();
  assert.equal(result.serverInfo.name, 'cloud-periodic-table');
  assert.equal(result.protocolVersion, '2025-06-18');
  assert.ok(result.capabilities.tools);
  assert.match(result.instructions, /Scaleway/);
});

test('the initialized notification is accepted without a body', async () => {
  const response = await POST(
    new Request(ENDPOINT, {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    })
  );
  assert.equal(response.status, 202);
});

test('tools/list exposes the two read-only tools', async () => {
  const response = await rpc('tools/list', {});
  const { result } = await response.json();
  const names = result.tools.map((tool) => tool.name).sort();
  assert.deepEqual(names, ['get_resource', 'search_resources']);
  for (const tool of result.tools) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.inputSchema.type, 'object');
  }
});

test('search_resources ranks the exact name first and links the resource page', async () => {
  const result = await call('search_resources', { query: 'Storage account', provider: 'azure' });
  const [first] = result.structuredContent.matches;
  assert.equal(first.id, 'storage-account');
  assert.equal(first.provider, 'Azure');
  assert.equal(first.url, 'https://tables.example/resource/storage-account');
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
});

test('get_resource returns naming rules, DNS zones and the file-based example', async () => {
  const result = await call('get_resource', { id: 'storage-account', example: 'bicep' });
  const data = result.structuredContent;
  assert.equal(data.name, 'Storage account');
  assert.equal(data.resourceType, 'Microsoft.Storage/storageAccounts');
  assert.ok(data.naming.abbreviation);
  assert.ok(data.privateEndpoints, 'Azure resources carry the private endpoint block');
  assert.equal(data.example.format, 'bicep');
  assert.match(data.example.code, /Microsoft\.Storage\/storageAccounts/);
});

test('get_resource omits the private endpoint block outside Azure', async () => {
  const { structuredContent } = await call('search_resources', { query: 's3', provider: 'aws' });
  const result = await call('get_resource', { id: structuredContent.matches[0].id });
  assert.equal(result.structuredContent.provider, 'AWS');
  assert.equal(result.structuredContent.privateEndpoints, undefined);
});

test('an unknown id is a tool error, not a protocol error', async () => {
  const result = await call('get_resource', { id: 'does-not-exist' });
  assert.equal(result.isError, true);
});

test('invalid arguments are reported as a tool error', async () => {
  const result = await call('search_resources', { query: '' });
  assert.equal(result.isError, true);
});

test('a cross-site browser request is refused', async () => {
  const response = await rpc('tools/list', {}, { origin: 'https://evil.example' });
  assert.equal(response.status, 403);
});

test('an oversized body is refused before parsing', async () => {
  const response = await POST(
    new Request(ENDPOINT, {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(70_000) } }),
    })
  );
  assert.equal(response.status, 413);
});

test('origins: none, the site itself and NEXT_PUBLIC_SITE_URL are allowed', () => {
  const from = (origin, headers = {}) =>
    isAllowedOrigin(new Request(ENDPOINT, { headers: origin ? { origin, ...headers } : headers }));
  assert.equal(from(null), true);
  assert.equal(from('http://localhost:3000'), true);
  assert.equal(from('https://tables.example'), true);
  assert.equal(from('http://localhost:4000'), false);
  // Docker port mapping: Next sees localhost:3000, the browser used :3417.
  assert.equal(from('http://localhost:3417', { host: 'localhost:3417' }), true);
});

test('the request origin follows the Host and X-Forwarded-* headers', () => {
  const origin = (headers) => requestOrigin(new Request(ENDPOINT, { headers }));
  assert.equal(origin({}), 'http://localhost:3000');
  assert.equal(origin({ host: 'localhost:3417' }), 'http://localhost:3417');
  assert.equal(
    origin({ host: 'app:3000', 'x-forwarded-proto': 'https', 'x-forwarded-host': 'cloud.example, proxy' }),
    'https://cloud.example'
  );
});

test('resource links use NEXT_PUBLIC_SITE_URL without its trailing slash', () => {
  assert.equal(mcpSiteUrl(new Request(ENDPOINT)), 'https://tables.example');
});
