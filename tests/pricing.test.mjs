/* tests/pricing.test.mjs
 *
 * The price card reads the Azure Retail Prices API through src/lib/pricing.ts.
 * The network is always mocked here: these tests pin the query the server
 * sends, how the answer is cleaned up, the cache and the status codes the
 * route returns. The other providers are covered by
 * tests/pricing-providers.test.mjs.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const pricing = loadTsModule(path.join(ROOT, 'src', 'lib', 'pricing.ts'));
const catalog = loadTsModule(path.join(ROOT, 'src', 'lib', 'price-catalog.ts'));
const { TtlCache } = loadTsModule(path.join(ROOT, 'src', 'lib', 'ttl-cache.ts'));
const azureData = loadTsModule(path.join(ROOT, 'src', 'app', 'data', 'azure.ts'));

const item = (overrides = {}) => ({
  retailPrice: 1,
  unitOfMeasure: '1 Hour',
  productName: 'Product',
  skuName: 'Standard',
  meterName: 'Meter',
  tierMinimumUnits: 0,
  ...overrides,
});

/** A fetch double answering the given pages in order and recording the URLs. */
function fakeFetch(pages) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    const page = pages[Math.min(calls.length - 1, pages.length - 1)];
    if (page instanceof Error) throw page;
    if (typeof page === 'number') return new Response('{}', { status: page });
    return new Response(JSON.stringify(page), { status: 200 });
  };
  return { impl, calls };
}

const options = (fetchImpl, extra = {}) => ({
  fetchImpl,
  cache: new TtlCache(),
  env: {},
  now: () => new Date('2026-12-08T10:00:00Z'),
  ...extra,
});

test('monthlyFactor turns time-based units into a monthly multiplier', () => {
  assert.equal(catalog.monthlyFactor('1 Hour'), 730);
  assert.equal(catalog.monthlyFactor('100 Hours'), 7.3);
  assert.equal(catalog.monthlyFactor('1/Day'), 30);
  assert.equal(catalog.monthlyFactor('1/Month'), 1);
  assert.equal(catalog.monthlyFactor('1 Month'), 1);
  assert.equal(catalog.monthlyFactor('Hrs'), 730);
  assert.equal(catalog.monthlyFactor('Mo'), 1);
  assert.equal(catalog.monthlyFactor('1 GB/Month'), undefined);
  assert.equal(catalog.monthlyFactor('GB-Mo'), undefined);
  assert.equal(catalog.monthlyFactor('LCU-Hrs'), undefined);
  assert.equal(catalog.monthlyFactor('10K'), undefined);
  assert.equal(catalog.monthlyFactor(''), undefined);
});

test('buildAzureFilter combines the service, region and product clauses', () => {
  assert.equal(
    pricing.buildAzureFilter(
      {
        serviceName: 'Virtual Machines',
        armSkuNames: ['Standard_B2s', 'Standard_D2s_v5'],
        productNameContains: 'Windows',
      },
      'westeurope'
    ),
    "serviceName eq 'Virtual Machines' and armRegionName eq 'westeurope' and " +
      "priceType eq 'Consumption' and contains(productName, 'Windows') and " +
      "(armSkuName eq 'Standard_B2s' or armSkuName eq 'Standard_D2s_v5')"
  );
});

test('buildAzureFilter uses the Global region and escapes quotes', () => {
  const filter = pricing.buildAzureFilter(
    { serviceName: "O'Service", productNames: ['A', 'B'], global: true },
    'westeurope'
  );
  assert.match(filter, /serviceName eq 'O''Service'/);
  assert.match(filter, /armRegionName eq 'Global'/);
  assert.match(filter, /\(productName eq 'A' or productName eq 'B'\)/);
});

test('buildAzureUrl targets the Retail Prices API with the currency', () => {
  const url = new URL(pricing.buildAzureUrl({ serviceName: 'Key Vault' }, 'westeurope', 'EUR'));
  assert.equal(url.origin + url.pathname, 'https://prices.azure.com/api/retail/prices');
  assert.equal(url.searchParams.get('currencyCode'), 'EUR');
  assert.match(url.searchParams.get('$filter'), /^serviceName eq 'Key Vault'/);
});

test('normalizeAzureItems applies exclusions, drops duplicates and sorts', () => {
  const rows = pricing.normalizeAzureItems(
    [
      item({ productName: 'VM B', meterName: 'B2s' }),
      item({ productName: 'VM A', meterName: 'D2s v5' }),
      item({ productName: 'VM A', meterName: 'D2s v5' }),
      item({ productName: 'VM A', meterName: 'D2s v5 Spot', skuName: 'Standard Spot' }),
      item({ productName: 'VM A', meterName: 'D2s v5', skuName: 'Standard Low Priority' }),
      item({ productName: 'VM A Windows', meterName: 'D2s v5' }),
      item({ productName: 'VM A', meterName: 'Broken', retailPrice: 'n/a' }),
    ],
    {
      serviceName: 'Virtual Machines',
      excludeProducts: ['Windows'],
      excludeMeters: ['Spot', 'Low Priority'],
    }
  );
  assert.deepEqual(
    rows.map((row) => `${row.product}/${row.meter}`),
    ['VM A/D2s v5', 'VM B/B2s']
  );
});

test('startingAt picks the cheapest monthly amount and skips usage-based units', () => {
  const rows = pricing.normalizeAzureItems(
    [
      item({ meterName: 'Free tier', retailPrice: 0 }),
      item({ meterName: 'Per GB', retailPrice: 0.01, unitOfMeasure: '1 GB/Month' }),
      item({ meterName: 'Hourly', retailPrice: 0.1, unitOfMeasure: '1 Hour' }),
      item({ meterName: 'Monthly', retailPrice: 50, unitOfMeasure: '1/Month' }),
      item({ meterName: 'Add-on', retailPrice: 0.001, unitOfMeasure: '1 Hour' }),
    ],
    { serviceName: 'Test' }
  );

  const best = pricing.startingAt(rows, ['Free tier', 'Per GB', 'Hourly', 'Monthly']);
  assert.equal(best.row.meter, 'Monthly');
  assert.equal(best.monthly, 50);
  assert.equal(best.estimated, false, 'a monthly price is not an estimate');

  const hourly = pricing.startingAt(rows, 'all');
  assert.equal(hourly.row.meter, 'Add-on');
  assert.equal(hourly.estimated, true, 'an hourly price times 730 is an estimate');
  assert.equal(pricing.startingAt(rows, undefined), undefined, 'no base meter, no headline');
  assert.equal(pricing.startingAt([], 'all'), undefined);
});

test('isBaseMeter matches the meter or the code, with a trailing wildcard', () => {
  const row = { product: 'P', sku: '', meter: 'Amazon EKS cluster usage in EU (Paris)', unit: '1 Hour', price: 0.1, tierMinimumUnits: 0, code: 'InstanceUsage:db.t4g.micro' };
  assert.equal(catalog.isBaseMeter(row, 'all'), true);
  assert.equal(catalog.isBaseMeter(row, ['Amazon EKS cluster usage*']), true);
  assert.equal(catalog.isBaseMeter(row, ['InstanceUsage:*']), true);
  assert.equal(catalog.isBaseMeter(row, ['InstanceUsage:db.t4g.micro']), true);
  assert.equal(catalog.isBaseMeter(row, ['InstanceUsage']), false, 'no wildcard, exact match');
  assert.equal(catalog.isBaseMeter({ ...row, code: undefined }, ['InstanceUsage:*']), false);
});

test('isRetailPricesUrl only accepts links back to the Retail Prices API', () => {
  const next = (skip) => `https://prices.azure.com:443/api/retail/prices?$skip=${skip}`;
  assert.equal(pricing.isRetailPricesUrl(next(1000)), true, 'the API writes :443 explicitly');
  assert.equal(pricing.isRetailPricesUrl('https://prices.azure.com/api/retail/prices?x=1'), true);
  assert.equal(pricing.isRetailPricesUrl('https://evil.example/api/retail/prices'), false);
  assert.equal(pricing.isRetailPricesUrl('http://prices.azure.com/api/retail/prices'), false);
  assert.equal(pricing.isRetailPricesUrl('https://prices.azure.com:8443/api/retail/prices'), false);
  assert.equal(pricing.isRetailPricesUrl('https://prices.azure.com/other'), false);
  assert.equal(pricing.isRetailPricesUrl(null), false);
  assert.equal(pricing.isRetailPricesUrl('not a url'), false);
});

const nextPage = (skip) => `https://prices.azure.com:443/api/retail/prices?$skip=${skip}`;

test('fetchAzurePriceRows follows NextPageLink, within a page limit', async () => {
  const { impl, calls } = fakeFetch([
    { Items: [item({ meterName: 'One' })], NextPageLink: nextPage(1000) },
    { Items: [item({ meterName: 'Two' })], NextPageLink: nextPage(2000) },
    { Items: [item({ meterName: 'Three' })], NextPageLink: nextPage(3000) },
    { Items: [item({ meterName: 'Four' })], NextPageLink: null },
  ]);
  const rows = await pricing.fetchAzurePriceRows(
    { serviceName: 'Test' },
    'westeurope',
    'USD',
    impl
  );
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.slice(1), [nextPage(1000), nextPage(2000)]);
  assert.deepEqual(rows.map((row) => row.meter).sort(), ['One', 'Three', 'Two']);
});

test('fetchAzurePriceRows stops at a NextPageLink pointing elsewhere', async () => {
  const { impl, calls } = fakeFetch([
    { Items: [item({ meterName: 'One' })], NextPageLink: 'https://evil.example/steal' },
  ]);
  const rows = await pricing.fetchAzurePriceRows({ serviceName: 'Test' }, 'westeurope', 'USD', impl);
  assert.equal(calls.length, 1);
  assert.equal(rows.length, 1);
});

test('fetchAzurePriceRows rejects an error status or an unexpected body', async () => {
  await assert.rejects(
    pricing.fetchAzurePriceRows({ serviceName: 'Test' }, 'westeurope', 'USD', fakeFetch([500]).impl)
  );
  await assert.rejects(
    pricing.fetchAzurePriceRows(
      { serviceName: 'Test' },
      'westeurope',
      'USD',
      fakeFetch([{ unexpected: true }]).impl
    )
  );
});

test('resolvePriceRequest answers a price sheet and caches it', async () => {
  const { impl, calls } = fakeFetch([
    { Items: [item({ productName: 'Key Vault', meterName: 'Operations', unitOfMeasure: '10K' })] },
  ]);
  const opts = options(impl);
  const request = { resourceId: 'key-vault', region: 'francecentral', currency: 'EUR' };

  const first = await pricing.resolvePriceRequest(request, opts);
  assert.equal(first.status, 200);
  assert.equal(first.body.provider, 'azure');
  assert.equal(first.body.region, 'francecentral');
  assert.equal(first.body.currency, 'EUR');
  assert.equal(first.body.rows.length, 1);
  assert.equal(first.body.totalRows, 1);
  assert.equal(first.body.startingAt, undefined);
  assert.equal(first.body.fetchedAt, '2026-12-08T10:00:00.000Z');
  assert.equal(first.body.source, 'Azure Retail Prices API');
  assert.match(new URL(calls[0]).searchParams.get('$filter'), /armRegionName eq 'francecentral'/);

  const second = await pricing.resolvePriceRequest(request, opts);
  assert.equal(second.status, 200);
  assert.equal(calls.length, 1, 'the second request must be served from the cache');

  await pricing.resolvePriceRequest({ ...request, currency: 'USD' }, opts);
  assert.equal(calls.length, 2, 'another currency is another cache entry');
});

test('resolvePriceRequest shares one upstream call between concurrent requests', async () => {
  const { impl, calls } = fakeFetch([{ Items: [item()] }]);
  const opts = options(impl);
  const results = await Promise.all(
    [1, 2, 3].map(() => pricing.resolvePriceRequest({ resourceId: 'firewall' }, opts))
  );
  assert.deepEqual(
    results.map((result) => result.status),
    [200, 200, 200]
  );
  assert.equal(calls.length, 1);
  assert.equal(results[0].body.region, catalog.DEFAULT_AZURE_REGION);
  assert.equal(results[0].body.currency, 'USD');
});

test('resolvePriceRequest reports failures without caching them', async () => {
  const { impl, calls } = fakeFetch([new Error('offline'), { Items: [item()] }]);
  const opts = options(impl);
  const failed = await pricing.resolvePriceRequest({ resourceId: 'bastion' }, opts);
  assert.deepEqual(failed, { status: 502, body: { error: 'upstream-error' } });
  const retried = await pricing.resolvePriceRequest({ resourceId: 'bastion' }, opts);
  assert.equal(retried.status, 200);
  assert.equal(calls.length, 2);
});

test('resolvePriceRequest validates its input before any network call', async () => {
  const { impl, calls } = fakeFetch([{ Items: [] }]);
  const opts = options(impl);
  const status = async (request, extra) =>
    (await pricing.resolvePriceRequest(request, { ...opts, ...extra })).body.error;

  assert.equal(await status({ resourceId: 'resource-group' }), 'no-mapping');
  assert.equal(await status({ resourceId: 'constructor' }), 'no-mapping');
  assert.equal(await status({ resourceId: '__proto__' }), 'no-mapping');
  assert.equal(await status({ resourceId: 'key-vault', region: 'mars' }), 'bad-region');
  assert.equal(
    await status({ resourceId: 'key-vault', region: "westeurope' or 1 eq 1" }),
    'bad-region'
  );
  assert.equal(await status({ resourceId: 'key-vault', currency: 'XYZ' }), 'bad-currency');
  assert.equal(await status({ resourceId: 'key-vault', region: 'eu-west-3' }), 'bad-region');
  assert.equal(
    await status({ resourceId: 'key-vault' }, { env: { PRICING_ENABLED: 'false' } }),
    'disabled'
  );
  assert.equal(calls.length, 0);
});

test('PRICING_CACHE_TTL_SECONDS sets the cache lifetime', () => {
  assert.equal(pricing.cacheTtlMs({}), 86400000);
  assert.equal(pricing.cacheTtlMs({ PRICING_CACHE_TTL_SECONDS: '60' }), 60000);
  assert.equal(pricing.cacheTtlMs({ PRICING_CACHE_TTL_SECONDS: '0' }), 0);
  assert.equal(pricing.cacheTtlMs({ PRICING_CACHE_TTL_SECONDS: 'soon' }), 86400000);
  assert.equal(pricing.pricingEnabled({}), true);
  assert.equal(pricing.pricingEnabled({ PRICING_ENABLED: 'off' }), false);
  assert.equal(pricing.pricingEnabled({ PRICING_ENABLED: 'yes' }), true);
});

test('TtlCache expires entries and drops the oldest beyond its size', async () => {
  let clock = 0;
  const cache = new TtlCache({ maxEntries: 2, now: () => clock });
  cache.set('a', 1, 1000);
  clock = 999;
  assert.equal(cache.get('a'), 1);
  clock = 1000;
  assert.equal(cache.get('a'), undefined);

  cache.set('a', 1, 1000);
  cache.set('b', 2, 1000);
  cache.set('c', 3, 1000);
  assert.equal(cache.size, 2);
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.get('c'), 3);

  cache.set('zero', 1, 0);
  assert.equal(cache.get('zero'), undefined, 'a zero TTL disables caching');

  let loads = 0;
  const load = async () => ++loads;
  assert.equal(await cache.getOrLoad('d', load, 1000), 1);
  assert.equal(await cache.getOrLoad('d', load, 1000), 1);
  assert.equal(loads, 1);
});

test('every Azure price mapping points to a catalogue resource', () => {
  const ids = new Set(azureData.columns.flatMap((column) => column.items.map((entry) => entry.id)));
  for (const [id, query] of Object.entries(catalog.AZURE_PRICE_QUERIES)) {
    assert.ok(ids.has(id), `price mapping "${id}" matches no Azure resource`);
    assert.ok(query.serviceName, `price mapping "${id}" has no serviceName`);
    assert.ok(
      query.startingAt === undefined ||
        query.startingAt === 'all' ||
        (Array.isArray(query.startingAt) && query.startingAt.length > 0),
      `price mapping "${id}" has an empty startingAt list`
    );
    assert.equal(catalog.hasPriceSource('azure', id), true);
  }
  assert.equal(catalog.hasPriceSource('azure', 'resource-group'), false);
  assert.equal(catalog.priceSupport('azure', 'resource-group'), 'free');
  assert.equal(catalog.priceSupport('azure', 'storsimple'), 'none');
  assert.equal(catalog.hasPriceSource('aws', 'key-vault'), false);
  assert.ok(catalog.AZURE_REGIONS[catalog.DEFAULT_AZURE_REGION]);
});
