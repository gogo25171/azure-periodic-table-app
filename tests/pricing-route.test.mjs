/* tests/pricing-route.test.mjs
 *
 * The /api/pricing/[id] route itself: status codes, JSON bodies and cache
 * headers. The route uses the shared caches and the global fetch, so fetch is
 * replaced for the duration of each test and every resource is asked once.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const route = loadTsModule(path.join(ROOT, 'src', 'app', 'api', 'pricing', '[id]', 'route.ts'));

const azureAnswer = fs.readFileSync(
  path.join(ROOT, 'tests', 'fixtures', 'pricing', 'azure-key-vault.json'),
  'utf8'
);

/** Calls GET with a stubbed global fetch; returns the response and the upstream URLs. */
async function get(id, query = '', upstream = async () => new Response(azureAnswer)) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    return upstream(url, init);
  };
  try {
    const request = new Request(`http://localhost/api/pricing/${encodeURIComponent(id)}${query}`);
    const response = await route.GET(request, { params: Promise.resolve({ id }) });
    return { response, body: await response.json(), calls };
  } finally {
    globalThis.fetch = original;
  }
}

test('the route answers a price sheet with public cache headers', async () => {
  const { response, body, calls } = await get('key-vault', '?region=francecentral&currency=EUR');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'public, max-age=3600, stale-while-revalidate=86400');
  assert.equal(body.provider, 'azure');
  assert.equal(body.region, 'francecentral');
  assert.equal(body.currency, 'EUR');
  assert.equal(body.rows.length, 4);
  assert.equal(calls.length, 1);
  assert.match(new URL(calls[0]).searchParams.get('$filter'), /armRegionName eq 'francecentral'/);
  assert.equal(route.dynamic, 'force-dynamic');
});

test('the route answers 404 no-mapping for a resource without a price source', async () => {
  for (const id of ['storsimple', 'resource-group', 'aws-lex-bot', 'not-a-resource']) {
    const { response, body, calls } = await get(id);
    assert.equal(response.status, 404, id);
    assert.deepEqual(body, { error: 'no-mapping' });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(calls.length, 0);
  }
});

test('the route answers 404 not-configured for Google Cloud without a key', async () => {
  const saved = process.env.GOOGLE_CLOUD_PRICING_API_KEY;
  delete process.env.GOOGLE_CLOUD_PRICING_API_KEY;
  try {
    const { response, body, calls } = await get('gcp-cloud-run');
    assert.equal(response.status, 404);
    assert.deepEqual(body, { error: 'not-configured' });
    assert.equal(calls.length, 0);
  } finally {
    if (saved !== undefined) process.env.GOOGLE_CLOUD_PRICING_API_KEY = saved;
  }
});

test('the route answers 400 for an unknown region or currency', async () => {
  const region = await get('bastion', '?region=moon');
  assert.equal(region.response.status, 400);
  assert.deepEqual(region.body, { error: 'bad-region' });
  const currency = await get('bastion', '?currency=BTC');
  assert.equal(currency.response.status, 400);
  assert.deepEqual(currency.body, { error: 'bad-currency' });
});

test('the route answers 502 when the pricing API fails', async () => {
  const { response, body } = await get('firewall', '', async () => new Response('down', { status: 500 }));
  assert.equal(response.status, 502);
  assert.deepEqual(body, { error: 'upstream-error' });
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('the route answers 404 disabled when PRICING_ENABLED is false', async () => {
  const saved = process.env.PRICING_ENABLED;
  process.env.PRICING_ENABLED = 'false';
  try {
    const { response, body, calls } = await get('api-management');
    assert.equal(response.status, 404);
    assert.deepEqual(body, { error: 'disabled' });
    assert.equal(calls.length, 0);
  } finally {
    if (saved === undefined) delete process.env.PRICING_ENABLED;
    else process.env.PRICING_ENABLED = saved;
  }
});
