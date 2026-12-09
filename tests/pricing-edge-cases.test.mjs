/* tests/pricing-edge-cases.test.mjs
 *
 * The rest of the pricing surface: the price sources stay self-contained (the
 * future price database importers reuse them), the configuration helpers,
 * the cache, the catalogue helpers, and the less common branches of each
 * source (units, localities, pagination, caching per currency). No network:
 * fetch is always a double.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const lib = (...parts) => loadTsModule(path.join(ROOT, 'src', 'lib', ...parts));
const pricing = lib('pricing.ts');
const catalog = lib('price-catalog.ts');
const shared = lib('price-sources', 'shared.ts');
const azure = lib('price-sources', 'azure.ts');
const aws = lib('price-sources', 'aws.ts');
const ovh = lib('price-sources', 'ovh.ts');
const scaleway = lib('price-sources', 'scaleway.ts');
const google = lib('price-sources', 'google.ts');
const awsMappings = lib('price-mappings', 'aws.ts');
const { TtlCache } = lib('ttl-cache.ts');

const SOURCES_DIR = path.join(ROOT, 'src', 'lib', 'price-sources');
const fixtureText = (name) =>
  fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'pricing', name), 'utf8');

const NOW = '2026-12-09T08:00:00.000Z';

/** Source context with a fetch double answering `answer(url, init)`. */
function context(answer, { env = {}, ttlMs = 60_000, datasets = new TtlCache() } = {}) {
  const calls = [];
  return {
    calls,
    fetchImpl: async (url, init = {}) => {
      calls.push({ url, init });
      const value = await answer(url, init, calls.length);
      if (value instanceof Response) return value;
      return new Response(typeof value === 'string' ? value : JSON.stringify(value), {
        status: 200,
      });
    },
    env,
    datasets,
    ttlMs,
    now: () => new Date(NOW),
  };
}

const requestOptions = (fetchImpl, extra = {}) => ({
  fetchImpl,
  env: {},
  cache: new TtlCache(),
  datasets: new TtlCache(),
  now: () => new Date(NOW),
  ...extra,
});

const row = (overrides = {}) => ({
  product: 'P',
  sku: '',
  meter: 'M',
  unit: '1 Hour',
  price: 1,
  tierMinimumUnits: 0,
  ...overrides,
});

// ---------------------------------------------------------------------------
// Self-contained price sources
// ---------------------------------------------------------------------------

/** Every module specifier of a TypeScript file (import, export from, require). */
function specifiers(source) {
  const found = [];
  const patterns = [
    /\bimport\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\bexport\s+(?:type\s+)?[^'"]*?\s+from\s+['"]([^'"]+)['"]/g,
    /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) found.push(match[1]);
  }
  return found;
}

test('the price sources only import each other, so importers can reuse them', () => {
  const files = fs.readdirSync(SOURCES_DIR).filter((file) => file.endsWith('.ts'));
  assert.ok(files.length >= 6, 'shared.ts and the five provider sources');
  for (const file of files) {
    const source = fs.readFileSync(path.join(SOURCES_DIR, file), 'utf8');
    for (const specifier of specifiers(source)) {
      assert.match(
        specifier,
        /^\.\/[\w-]+$/,
        `${file} imports "${specifier}": price sources must not depend on site code`
      );
      const target = path.join(SOURCES_DIR, `${specifier.slice(2)}.ts`);
      assert.ok(fs.existsSync(target), `${file} imports a missing module ${specifier}`);
    }
    assert.doesNotMatch(source, /process\.env/, `${file} must read the env from its context`);
  }
});

test('the specifier scan sees every import form', () => {
  const found = specifiers(
    "import a from './a';\nimport type { B } from '@/b';\nimport {\n  c,\n} from '../c';\nexport { d } from 'd';\nconst e = require('e');\nimport './f';"
  );
  assert.deepEqual(found.sort(), ['../c', './a', './f', '@/b', 'd', 'e'].sort());
});

test('the site re-exports the row helpers of the sources unchanged', () => {
  assert.equal(catalog.sortRows, shared.sortRows);
  assert.equal(catalog.uniqueRows, shared.uniqueRows);
  assert.equal(catalog.monthlyFactor, shared.monthlyFactor);
  assert.equal(catalog.HOURS_PER_MONTH, 730);
});

test('noDatasetCache loads on every call, so a one-shot importer reads fresh data', async () => {
  let loads = 0;
  const load = async () => ({ value: (loads += 1), fetchedAt: NOW });
  assert.equal((await shared.noDatasetCache.getOrLoad('k', load, 1000)).value, 1);
  assert.equal((await shared.noDatasetCache.getOrLoad('k', load, 1000)).value, 2);

  const ctx = context(() => JSON.parse(fixtureText('scaleway-products.json')), {
    datasets: shared.noDatasetCache,
  });
  const query = { categories: ['Instance'] };
  await scaleway.loadScalewayPrices(query, 'fr-par', ctx);
  await scaleway.loadScalewayPrices(query, 'fr-par', ctx);
  assert.equal(ctx.calls.length, 2);
});

test('a source works with any object that has getOrLoad', async () => {
  const keys = [];
  const datasets = {
    getOrLoad: async (key, load) => {
      keys.push(key);
      return load();
    },
  };
  const ctx = context(() => JSON.parse(fixtureText('ovh-cloud-catalog.json')), { datasets });
  const result = await ovh.loadOvhPrices({ planPrefixes: ['d2-'] }, 'standard', 'EUR', ctx);
  assert.deepEqual(keys, ['ovh|catalog|FR']);
  assert.ok(result.rows.length > 0);
  assert.equal(result.fetchedAt, NOW);
});

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

test('pricingEnabled is on by default and off only for explicit false values', () => {
  for (const value of [undefined, '', '  ', 'true', 'TRUE', 'yes', '1', 'on']) {
    assert.equal(pricing.pricingEnabled({ PRICING_ENABLED: value }), true, String(value));
  }
  for (const value of ['false', 'FALSE', ' false ', '0', 'no', 'off', 'Off']) {
    assert.equal(pricing.pricingEnabled({ PRICING_ENABLED: value }), false, value);
  }
  assert.equal(pricing.pricingEnabled({}), true);
});

test('cacheTtlMs reads seconds and falls back to one day on invalid values', () => {
  const day = 24 * 60 * 60 * 1000;
  assert.equal(pricing.cacheTtlMs({}), day);
  assert.equal(pricing.cacheTtlMs({ PRICING_CACHE_TTL_SECONDS: '' }), day);
  assert.equal(pricing.cacheTtlMs({ PRICING_CACHE_TTL_SECONDS: ' 60 ' }), 60_000);
  assert.equal(pricing.cacheTtlMs({ PRICING_CACHE_TTL_SECONDS: '0' }), 0);
  assert.equal(pricing.cacheTtlMs({ PRICING_CACHE_TTL_SECONDS: '1.5' }), 1500);
  assert.equal(pricing.cacheTtlMs({ PRICING_CACHE_TTL_SECONDS: '-5' }), day);
  assert.equal(pricing.cacheTtlMs({ PRICING_CACHE_TTL_SECONDS: 'abc' }), day);
  assert.equal(pricing.cacheTtlMs({ PRICING_CACHE_TTL_SECONDS: 'Infinity' }), day);
});

test('maxOfferBytes reads megabytes and ignores zero, negative or invalid values', () => {
  const mb = 1024 * 1024;
  assert.equal(aws.maxOfferBytes({}), 400 * mb);
  assert.equal(aws.maxOfferBytes({ PRICING_AWS_MAX_OFFER_MB: '64' }), 64 * mb);
  assert.equal(aws.maxOfferBytes({ PRICING_AWS_MAX_OFFER_MB: ' 0.5 ' }), 0.5 * mb);
  for (const value of ['0', '-1', 'big', '']) {
    assert.equal(aws.maxOfferBytes({ PRICING_AWS_MAX_OFFER_MB: value }), 400 * mb, value);
  }
});

// ---------------------------------------------------------------------------
// TtlCache
// ---------------------------------------------------------------------------

test('TtlCache ignores a zero or negative lifetime', () => {
  const cache = new TtlCache();
  cache.set('a', 1, 0);
  cache.set('b', 2, -10);
  assert.equal(cache.size, 0);
  assert.equal(cache.get('a'), undefined);
});

test('TtlCache drops an expired entry when it is read', () => {
  let now = 0;
  const cache = new TtlCache({ now: () => now });
  cache.set('a', 1, 100);
  now = 99;
  assert.equal(cache.get('a'), 1);
  now = 100;
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.size, 0);
});

test('TtlCache refreshes the position and lifetime of a key set again', () => {
  let now = 0;
  const cache = new TtlCache({ maxEntries: 2, now: () => now });
  cache.set('a', 1, 100);
  cache.set('b', 2, 100);
  cache.set('a', 3, 500);
  cache.set('c', 4, 100);
  assert.equal(cache.get('b'), undefined, 'b became the oldest key');
  assert.equal(cache.get('a'), 3);
  now = 200;
  assert.equal(cache.get('a'), 3, 'the new lifetime applies');
});

test('TtlCache.clear empties the entries and forgets loads in flight', async () => {
  const cache = new TtlCache();
  cache.set('a', 1, 1000);
  let release;
  const slow = cache.getOrLoad('b', () => new Promise((resolve) => (release = resolve)), 1000);
  cache.clear();
  assert.equal(cache.size, 0);
  let loads = 0;
  assert.equal(await cache.getOrLoad('b', async () => (loads += 1), 1000), 1);
  release(99);
  assert.equal(await slow, 99);
  assert.equal(loads, 1);
});

test('TtlCache with a zero lifetime shares a load in flight but keeps nothing', async () => {
  const cache = new TtlCache();
  let loads = 0;
  const load = async () => (loads += 1);
  const [a, b] = await Promise.all([cache.getOrLoad('k', load, 0), cache.getOrLoad('k', load, 0)]);
  assert.deepEqual([a, b], [1, 1]);
  assert.equal(await cache.getOrLoad('k', load, 0), 2);
  assert.equal(cache.size, 0);
});

// ---------------------------------------------------------------------------
// Catalogue helpers
// ---------------------------------------------------------------------------

test('priceSupport tells live, free and none apart, per provider', () => {
  assert.equal(catalog.priceSupport('azure', 'key-vault'), 'live');
  assert.equal(catalog.priceSupport('azure', 'resource-group'), 'free');
  assert.equal(catalog.priceSupport('azure', 'no-such-resource'), 'none');
  assert.equal(catalog.priceSupport('aws', 'key-vault'), 'none', 'mappings are per provider');
  assert.equal(catalog.priceSupport('nowhere', 'key-vault'), 'none');
  assert.equal(catalog.hasPriceSource('azure', 'key-vault'), true);
  assert.equal(catalog.hasPriceSource('azure', 'resource-group'), false);
  assert.equal(catalog.hasPriceSource('azure', 'constructor'), false);
});

test('isPriceCurrency checks the currencies of the provider source', () => {
  assert.equal(catalog.isPriceCurrency('EUR'), true, 'Azure by default');
  assert.equal(catalog.isPriceCurrency('EUR', 'aws'), false);
  assert.equal(catalog.isPriceCurrency('GBP', 'ovh'), true);
  assert.equal(catalog.isPriceCurrency('USD', 'scaleway'), false);
  assert.equal(catalog.isPriceCurrency('USD', 'nowhere'), false);
  assert.equal(catalog.isPriceCurrency('usd'), false, 'codes are upper case');
  assert.equal(catalog.isPriceCurrency(42), false);
  assert.equal(catalog.isPriceCurrency(undefined), false);
});

test('PRICE_CURRENCIES lists each supported currency once', () => {
  const currencies = catalog.PRICE_CURRENCIES;
  assert.equal(new Set(currencies).size, currencies.length);
  for (const code of ['USD', 'EUR', 'GBP', 'JPY']) assert.ok(currencies.includes(code), code);
});

test('PRICE_MAPPED_IDS joins the mappings and the free resources of each provider', () => {
  for (const provider of Object.keys(catalog.PRICE_SOURCES)) {
    const expected = [
      ...Object.keys(catalog.PRICE_QUERIES[provider]),
      ...catalog.FREE_RESOURCES[provider],
    ];
    assert.deepEqual(catalog.PRICE_MAPPED_IDS[provider], expected, provider);
  }
});

test('the base meters named by a mapping exist as a list or as all', () => {
  for (const [provider, queries] of Object.entries(catalog.PRICE_QUERIES)) {
    for (const [id, query] of Object.entries(queries)) {
      const meters = query.startingAt;
      if (meters === undefined || meters === 'all') continue;
      assert.ok(Array.isArray(meters) && meters.length > 0, `${provider}/${id}: empty base meters`);
      for (const name of meters) assert.ok(name.trim(), `${provider}/${id}: blank base meter`);
    }
  }
});

test('monthlyFactor handles decimals, zero quantities and padding', () => {
  assert.equal(catalog.monthlyFactor('  1 Hour  '), 730);
  assert.equal(catalog.monthlyFactor('1.5 Hours'), 730 / 1.5);
  assert.equal(catalog.monthlyFactor('0 Hours'), undefined);
  assert.equal(catalog.monthlyFactor('Day'), 30);
  assert.equal(catalog.monthlyFactor('1 Year'), undefined, 'not a monthly period');
  assert.equal(catalog.monthlyFactor('1 Hour/GB'), undefined);
});

test('startingAt marks daily prices as estimates and keeps the first of equal amounts', () => {
  const daily = row({ meter: 'Daily', unit: '1 Day', price: 1 });
  const monthly = row({ meter: 'Monthly', unit: '1 Month', price: 30 });
  const first = catalog.startingAt([daily, monthly], 'all');
  assert.equal(first.row, daily);
  assert.equal(first.monthly, 30);
  assert.equal(first.estimated, true);
  const second = catalog.startingAt([monthly, daily], 'all');
  assert.equal(second.row, monthly);
  assert.equal(second.estimated, false);
  assert.equal(catalog.startingAt([], 'all'), undefined);
  assert.equal(catalog.startingAt([daily], []), undefined, 'an empty list matches nothing');
});

test('isBaseMeter matches a code prefix even when the meter differs', () => {
  const instance = row({ meter: 'Linux t3.micro', code: 'BoxUsage:t3.micro' });
  assert.equal(catalog.isBaseMeter(instance, ['BoxUsage:*']), true);
  assert.equal(catalog.isBaseMeter(instance, ['BoxUsage']), false, 'exact names are exact');
  assert.equal(catalog.isBaseMeter(row({ meter: 'Hour' }), ['Hour']), true);
  assert.equal(catalog.isBaseMeter(row(), ['*']), true, 'a bare star matches everything');
});

test('uniqueRows keeps rows that differ by tier or price only', () => {
  const rows = shared.uniqueRows([row(), row({ tierMinimumUnits: 10 }), row({ price: 2 }), row()]);
  assert.equal(rows.length, 3);
});

// ---------------------------------------------------------------------------
// Request handling
// ---------------------------------------------------------------------------

test('regions are own keys of the picker: inherited names are refused', async () => {
  let calls = 0;
  const opts = requestOptions(async () => {
    calls += 1;
    return new Response('{}');
  });
  for (const region of ['__proto__', 'toString', 'constructor', 'hasOwnProperty']) {
    const result = await pricing.resolvePriceRequest({ resourceId: 'key-vault', region }, opts);
    assert.deepEqual(result, { status: 400, body: { error: 'bad-region' } }, region);
  }
  const unknown = await pricing.resolvePriceRequest({ resourceId: 'toString' }, opts);
  assert.equal(unknown.body.error, 'no-mapping');
  assert.equal(calls, 0);
});

test('empty region and currency fall back to the source defaults', async () => {
  const opts = requestOptions(async () =>
    new Response(JSON.stringify({ Items: [], NextPageLink: null }))
  );
  const result = await pricing.resolvePriceRequest(
    { resourceId: 'key-vault', region: '', currency: '' },
    opts
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.region, catalog.PRICE_SOURCES.azure.defaultRegion);
  assert.equal(result.body.currency, 'USD');
  assert.deepEqual(result.body.rows, []);
  assert.equal(result.body.totalRows, 0);
  assert.equal(result.body.startingAt, undefined, 'no rows, no headline');
  assert.equal(result.body.fetchedAt, NOW);
});

test('PRICING_CACHE_TTL_SECONDS=0 reads the API on every request', async () => {
  let calls = 0;
  const opts = requestOptions(
    async () => {
      calls += 1;
      return new Response(JSON.stringify({ Items: [] }));
    },
    { env: { PRICING_CACHE_TTL_SECONDS: '0' } }
  );
  await pricing.resolvePriceRequest({ resourceId: 'key-vault' }, opts);
  await pricing.resolvePriceRequest({ resourceId: 'key-vault' }, opts);
  assert.equal(calls, 2);
});

test('each region and currency is a separate cache entry', async () => {
  const urls = [];
  const opts = requestOptions(async (url) => {
    urls.push(url);
    return new Response(JSON.stringify({ Items: [] }));
  });
  await pricing.resolvePriceRequest({ resourceId: 'key-vault', currency: 'EUR' }, opts);
  await pricing.resolvePriceRequest({ resourceId: 'key-vault', currency: 'USD' }, opts);
  await pricing.resolvePriceRequest(
    { resourceId: 'key-vault', currency: 'EUR', region: 'northeurope' },
    opts
  );
  await pricing.resolvePriceRequest({ resourceId: 'key-vault', currency: 'EUR' }, opts);
  assert.equal(urls.length, 3);
  assert.equal(opts.cache.size, 3);
  assert.match(urls[0], /currencyCode=EUR/);
  assert.match(decodeURIComponent(urls[2].replace(/\+/g, ' ')), /armRegionName eq 'northeurope'/);
});

test('awsOfferQueries returns every mapping of the same offer file', () => {
  const s3 = awsMappings.AWS_PRICE_QUERIES['aws-s3-bucket'];
  const sameOffer = pricing.awsOfferQueries(s3);
  assert.ok(sameOffer.includes(s3));
  assert.ok(sameOffer.every((query) => query.offer === s3.offer));
  const ec2 = pricing.awsOfferQueries(awsMappings.AWS_PRICE_QUERIES['aws-ec2-instance']);
  assert.ok(ec2.length > 1, 'instances, scale groups and node groups share AmazonEC2');
});

// ---------------------------------------------------------------------------
// Azure
// ---------------------------------------------------------------------------

test('loadAzurePrices stamps the rows with the time of the read', async () => {
  const ctx = context(() => ({
    Items: [{ retailPrice: 0.5, unitOfMeasure: '1 Hour', productName: 'P', skuName: 'S', meterName: 'M' }],
  }));
  const result = await azure.loadAzurePrices({ serviceName: 'X' }, 'westeurope', 'EUR', ctx);
  assert.equal(result.fetchedAt, NOW);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].tierMinimumUnits, 0, 'a missing tier means from the first unit');
  assert.equal(ctx.calls[0].init.cache, 'no-store');
  assert.ok(ctx.calls[0].init.signal, 'a timeout signal is always sent');
});

test('normalizeAzureItems drops negative and non-numeric prices but keeps free meters', () => {
  const rows = azure.normalizeAzureItems(
    [
      { retailPrice: -1, meterName: 'Negative' },
      { retailPrice: '1', meterName: 'String' },
      { retailPrice: 0, meterName: 'Free', unitOfMeasure: '1 Hour' },
      { retailPrice: 2, meterName: 'Spot', skuName: 'D2 Spot' },
    ],
    { serviceName: 'X', excludeMeters: ['Spot'] }
  );
  assert.deepEqual(
    rows.map((r) => r.meter),
    ['Free']
  );
  assert.equal(rows[0].product, '', 'missing text fields become empty strings');
});

// ---------------------------------------------------------------------------
// AWS
// ---------------------------------------------------------------------------

test('offerUrl encodes the offer and the region', () => {
  assert.equal(
    aws.offerUrl('AmazonS3', 'eu-west-3'),
    'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/eu-west-3/index.csv'
  );
  assert.match(aws.offerUrl('a/b', 'x y'), /\/a%2Fb\/current\/x%20y\/index\.csv$/);
});

test('awsUnit renames single time units only', () => {
  assert.equal(aws.awsUnit('Hrs'), '1 Hour');
  assert.equal(aws.awsUnit('Day'), '1 Day');
  assert.equal(aws.awsUnit('Months'), '1 Month');
  assert.equal(aws.awsUnit('100 Hours'), '100 Hours', 'a quantity stays as published');
  assert.equal(aws.awsUnit('GB-Mo'), 'GB-Mo');
  assert.equal(aws.awsUnit(''), '');
});

test('usageCode keeps usage types of unknown regions and global files whole', () => {
  assert.equal(aws.usageCode('EUW3-BoxUsage:t3.micro', 'eu-west-3'), 'BoxUsage:t3.micro');
  assert.equal(aws.usageCode('EU-Requests-Tier1', 'eu-west-1'), 'Requests-Tier1');
  assert.equal(aws.usageCode('EUW3-BoxUsage', 'eu-west-1'), 'EUW3-BoxUsage', 'other region');
  assert.equal(aws.usageCode('DNS-Queries', aws.AWS_GLOBAL_REGION), 'DNS-Queries');
});

test('every AWS region of the picker has a usage type prefix', () => {
  for (const region of Object.keys(awsMappings.AWS_REGIONS)) {
    assert.ok(aws.AWS_USAGE_PREFIXES[region], region);
  }
});

test('csvLines drops carriage returns and yields a last line without a line break', async () => {
  const lines = [];
  const body = new Response('a,b\r\n"c\r\nd",e\r\nlast').body;
  for await (const line of aws.csvLines(body, 1000)) lines.push(line);
  assert.deepEqual(lines, ['a,b', '"c\r\nd",e', 'last']);
});

test('loadAwsPrices keeps the rows of every query of the offer in one download', async () => {
  const csv = [
    '"FormatVersion","v1.0"',
    '"SKU","TermType","PriceDescription","Unit","PricePerUnit","StartingRange","Product Family","usageType","Storage Class"',
    '"A","OnDemand","Standard storage","GB-Mo","0.024","0","Storage","EUW3-TimedStorage-ByteHrs","General Purpose"',
    '"B","OnDemand","PUT requests","Requests","0.000005","0","API Request","EUW3-Requests-Tier1",""',
    '"C","Reserved","Standard storage","GB-Mo","0.01","0","Storage","EUW3-TimedStorage-ByteHrs","General Purpose"',
  ].join('\n');
  const ctx = context(() => new Response(csv));
  const storage = { offer: 'AmazonS3', where: { 'Product Family': ['Storage'] }, skuColumn: 'Storage Class' };
  const requests = { offer: 'AmazonS3', where: { 'Product Family': ['API Request'] } };

  const first = await aws.loadAwsPrices(storage, 'eu-west-3', ctx, [storage, requests]);
  const second = await aws.loadAwsPrices(requests, 'eu-west-3', ctx, [storage, requests]);
  assert.equal(ctx.calls.length, 1, 'one download for both resources');
  assert.deepEqual(
    first.rows.map((r) => [r.sku, r.unit, r.price, r.code]),
    [['General Purpose', 'GB-Mo', 0.024, 'TimedStorage-ByteHrs']]
  );
  assert.deepEqual(
    second.rows.map((r) => r.meter),
    ['PUT requests']
  );
  assert.equal(second.fetchedAt, first.fetchedAt);
});

test('loadAwsPrices adds the query itself when the offer list lacks it', async () => {
  const csv =
    '"SKU","TermType","PriceDescription","Unit","PricePerUnit","StartingRange","Product Family","usageType"\n' +
    '"A","OnDemand","Requests","Requests","0.4","0","Queue","EUW3-Requests"';
  const ctx = context(() => new Response(csv));
  const query = { offer: 'AWSQueueService' };
  const result = await aws.loadAwsPrices(query, 'eu-west-3', ctx, []);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].product, 'Queue');
});

test('awsRows falls back to the offer name and a zero tier', () => {
  const rows = aws.awsRows(
    [
      { TermType: 'OnDemand', PricePerUnit: '1', PriceDescription: 'x', Unit: 'Hrs', StartingRange: 'Inf' },
    ],
    { offer: 'AmazonMQ', skuColumn: 'Instance Type' },
    'eu-west-3'
  );
  assert.equal(rows[0].product, 'AmazonMQ');
  assert.equal(rows[0].sku, '');
  assert.equal(rows[0].tierMinimumUnits, 0);
  assert.equal(rows[0].unit, '1 Hour');
});

// ---------------------------------------------------------------------------
// OVHcloud
// ---------------------------------------------------------------------------

test('ovhLocation reads named 3-AZ variants, local zones and plain plans', () => {
  assert.deepEqual(ovh.ovhLocation('storage-standard-3AZ.consumption'), {
    base: 'storage-standard.consumption',
    location: '3az',
  });
  assert.deepEqual(ovh.ovhLocation('b3-8.consumption.LZ.EU'), {
    base: 'b3-8.consumption',
    location: 'lz.eu',
  });
  assert.deepEqual(ovh.ovhLocation('b3-8.consumption'), { base: 'b3-8.consumption', location: 'standard' });
  assert.deepEqual(ovh.ovhLocation('gateway.s.hour'), { base: 'gateway.s.hour', location: 'standard' });
});

test('normalizeOvhCatalog names the billing period of each price', () => {
  const addon = (planCode, pricing, invoiceName = 'plan') => ({
    planCode,
    invoiceName,
    pricings: [{ capacities: ['consumption'], price: 100_000_000, ...pricing }],
  });
  const prices = ovh.normalizeOvhCatalog({
    addons: [
      addon('a.consumption', { intervalUnit: 'month' }),
      addon('b.minute.consumption', {}),
      addon('c.day.consumption', {}),
      addon('d.unit.consumption', {}),
      addon('e.consumption', { description: 'price for one unit' }),
      addon('f.consumption', { description: 'monthly fee' }),
      addon('g.consumption', {}, 'Hourly usage for Gateway S (#REGION#)'),
    ],
  });
  assert.deepEqual(
    prices.map((p) => p.period),
    ['Month', 'Minute', 'Day', 'Unit', 'Unit', 'Month', 'Hour']
  );
  assert.equal(prices[0].price, 1, 'prices are in 1e-8 of the currency');
  assert.equal(prices[6].name, 'Gateway S', 'the invoice name loses its usage and region words');
});

test('ovhRows capitalises the meter, falls back to the period and applies per and excludePlans', () => {
  const prices = [
    { planCode: 'storage.consumption', base: 'storage.consumption', location: 'standard', name: 'Storage', description: 'hourly prices', period: 'Hour', price: 0.00001 },
    { planCode: 'storage-archive.consumption', base: 'storage-archive.consumption', location: 'standard', name: 'Archive', description: '', period: 'Hour', price: 0.000002 },
    { planCode: 'storage.consumption.3AZ', base: 'storage.consumption', location: '3az', name: 'Storage', description: '', period: 'Hour', price: 0.00002 },
  ];
  const rows = ovh.ovhRows(prices, { planPrefixes: ['storage'], per: 'GB' }, 'standard');
  assert.deepEqual(
    rows.map((r) => [r.product, r.meter, r.unit]),
    [
      ['Archive', 'Hour', '1 GB/Hour'],
      ['Storage', 'Hourly prices', '1 GB/Hour'],
    ]
  );
  const filtered = ovh.ovhRows(prices, { planPrefixes: ['storage'], excludePlans: ['archive'] }, 'standard');
  assert.deepEqual(
    filtered.map((r) => r.unit),
    ['1 Hour']
  );
  assert.equal(ovh.ovhRows(prices, { planPrefixes: ['storage'] }, '3az').length, 1);
});

test('the GBP catalogue is read from the GB subsidiary', async () => {
  const ctx = context(() => JSON.parse(fixtureText('ovh-cloud-catalog.json')));
  await ovh.loadOvhPrices({ planPrefixes: ['d2-'] }, 'standard', 'GBP', ctx);
  assert.match(ctx.calls[0].url, /ovhSubsidiary=GB$/);
  assert.equal(ctx.calls[0].init.headers.accept, 'application/json');
});

// ---------------------------------------------------------------------------
// Scaleway
// ---------------------------------------------------------------------------

const scalewayProduct = (overrides = {}) => ({
  sku: '/instance/server/dev1_s/fr-par-1',
  product_category: 'Instance',
  product: 'DEV1-S',
  description: 'DEV1-S - fr-par-1 (0.01€ per hour)',
  locality: { zone: 'fr-par-1' },
  price: { retail_price: { units: 0, nanos: 10_000_000 } },
  unit_of_measure: { unit: 'hour', size: 1 },
  status: 'general_availability',
  ...overrides,
});

test('normalizeScalewayProducts reads regions from zones, regions, datacenters and global', () => {
  const products = scaleway.normalizeScalewayProducts([
    scalewayProduct(),
    scalewayProduct({ locality: { region: 'nl-ams' } }),
    scalewayProduct({ locality: { datacenter: 'fr-par-DC3' } }),
    scalewayProduct({ locality: { global: true } }),
    scalewayProduct({ locality: null }),
  ]);
  assert.deepEqual(
    products.map((p) => p.region),
    ['fr-par', 'nl-ams', 'fr-par', 'global', '']
  );
});

test('normalizeScalewayProducts writes units with their size and cleans labels and codes', () => {
  const [storage, server, unknown, none] = scaleway.normalizeScalewayProducts([
    scalewayProduct({
      sku: '/block/sbs_5k/fr-par',
      description: 'Block storage 5K - fr-par',
      unit_of_measure: { unit: 'gigabyte', size: 1000 },
      locality: { region: 'fr-par' },
    }),
    scalewayProduct({
      properties: { hardware: { cpu: { threads: 8 }, ram: { description: '32 GiB' } } },
    }),
    scalewayProduct({ unit_of_measure: { unit: 'request', size: 0 } }),
    scalewayProduct({ unit_of_measure: null, description: '' }),
  ]);
  assert.equal(storage.unit, '1000 GB');
  assert.equal(storage.label, 'Block storage 5K');
  assert.equal(storage.code, '/block/sbs_5k');
  assert.equal(server.hardware, '8 vCPU, 32 GiB');
  assert.equal(server.label, 'DEV1-S');
  assert.equal(server.code, '/instance/server/dev1_s');
  assert.equal(unknown.unit, '1 request', 'unknown units are kept, a size of 0 counts as 1');
  assert.equal(none.unit, '');
  assert.equal(none.label, 'DEV1-S', 'the product name replaces an empty description');
});

test('normalizeScalewayProducts drops retired and end-of-life products', () => {
  const products = scaleway.normalizeScalewayProducts([
    scalewayProduct({ status: 'retired' }),
    scalewayProduct({ status: 'end_of_life' }),
    scalewayProduct({ status: 'preview' }),
    null,
    'text',
  ]);
  assert.equal(products.length, 1);
});

test('fetchScalewayCatalog without total_count stops at the first short page', async () => {
  const ctx = context(() => ({ products: [scalewayProduct()] }));
  const products = await scaleway.fetchScalewayCatalog(ctx);
  assert.equal(products.length, 1);
  assert.equal(ctx.calls.length, 1);
});

test('fetchScalewayCatalog without total_count reads on after a full page', async () => {
  const full = Array.from({ length: 1000 }, () => scalewayProduct());
  const ctx = context((url, init, call) => ({ products: call === 1 ? full : [] }));
  const products = await scaleway.fetchScalewayCatalog(ctx);
  assert.equal(ctx.calls.length, 2);
  assert.match(ctx.calls[1].url, /page=2/);
  assert.equal(products.length, 1000);
});

test('scalewayRows keeps global products and applies every filter', () => {
  const catalogRows = scaleway.normalizeScalewayProducts([
    scalewayProduct(),
    scalewayProduct({ product: 'GPU-3070-S', sku: '/instance/server/gpu/fr-par-1' }),
    scalewayProduct({ product: 'IPv4', product_category: 'Instance', sku: '/instance/ip/global', locality: { global: true } }),
    scalewayProduct({ locality: { zone: 'pl-waw-1' } }),
    scalewayProduct({ product_category: 'Storage', sku: '/storage/fr-par' }),
  ]);
  const all = scaleway.scalewayRows(catalogRows, { categories: ['Instance'] }, 'fr-par');
  assert.deepEqual(
    all.map((r) => r.product),
    ['DEV1-S', 'GPU-3070-S', 'IPv4']
  );
  const servers = scaleway.scalewayRows(
    catalogRows,
    { categories: ['Instance'], codePrefixes: ['/instance/server/'], excludeProducts: ['gpu'] },
    'fr-par'
  );
  assert.deepEqual(
    servers.map((r) => r.product),
    ['DEV1-S']
  );
  const included = scaleway.scalewayRows(catalogRows, { categories: ['Instance'], productIncludes: ['ipv4'] }, 'fr-par');
  assert.deepEqual(
    included.map((r) => r.product),
    ['IPv4']
  );
});

// ---------------------------------------------------------------------------
// Google Cloud
// ---------------------------------------------------------------------------

const googleSku = (overrides = {}) => ({
  skuId: 'AAAA-BBBB',
  description: 'E2 Instance Core running in Belgium',
  category: { resourceGroup: 'CPU', usageType: 'OnDemand' },
  serviceRegions: ['europe-west1'],
  pricingInfo: [
    {
      pricingExpression: {
        usageUnit: 'h',
        usageUnitDescription: 'hour',
        tieredRates: [{ startUsageAmount: 0, unitPrice: { units: '0', nanos: 21811590 } }],
      },
    },
  ],
  ...overrides,
});

test('normalizeGoogleSkus names hourly, daily and monthly units and keeps the others', () => {
  const expression = (usageUnit, usageUnitDescription) => [
    {
      pricingExpression: {
        usageUnit,
        usageUnitDescription,
        tieredRates: [{ unitPrice: { units: '1' } }],
      },
    },
  ];
  const skus = google.normalizeGoogleSkus([
    googleSku({ pricingInfo: expression('h', 'hour') }),
    googleSku({ pricingInfo: expression('d', 'day') }),
    googleSku({ pricingInfo: expression('mo', 'month') }),
    googleSku({ pricingInfo: expression('GiBy.mo', 'gibibyte month') }),
    googleSku({ pricingInfo: expression('count', '') }),
  ]);
  assert.deepEqual(
    skus.map((s) => s.unit),
    ['1 Hour', '1 Day', '1 Month', '1 gibibyte month', '1 count']
  );
  assert.equal(skus[0].tiers[0].start, 0, 'a missing start is the first unit');
});

test('normalizeGoogleSkus skips SKUs without pricing info or valid rates', () => {
  const skus = google.normalizeGoogleSkus([
    googleSku({ pricingInfo: [] }),
    googleSku({ pricingInfo: [{ pricingExpression: { tieredRates: [{ unitPrice: null }] } }] }),
    googleSku({ pricingInfo: 'none' }),
    null,
    googleSku({ serviceRegions: undefined, category: undefined }),
  ]);
  assert.equal(skus.length, 1);
  assert.deepEqual(skus[0].regions, []);
  assert.equal(skus[0].group, '');
});

test('googleRows keeps on-demand SKUs of the region or global, filtered by description', () => {
  const skus = google.normalizeGoogleSkus([
    googleSku(),
    googleSku({ skuId: 'SPOT', category: { resourceGroup: 'CPU', usageType: 'Preemptible' } }),
    googleSku({ skuId: 'US', serviceRegions: ['us-central1'] }),
    googleSku({ skuId: 'GLOBAL', description: 'E2 Instance Core egress', serviceRegions: ['global'] }),
    googleSku({ skuId: 'N2', description: 'N2 Instance Core running in Belgium' }),
  ]);
  const rows = google.googleRows(
    skus,
    { services: ['Compute Engine'], descriptionIncludes: ['e2 instance'], excludeDescriptions: ['egress'] },
    'europe-west1'
  );
  assert.deepEqual(
    rows.map((r) => r.code),
    ['AAAA-BBBB']
  );
  assert.equal(rows[0].unit, '1 Hour');
  const withGlobal = google.googleRows(skus, { services: ['Compute Engine'] }, 'europe-west1');
  assert.deepEqual(
    withGlobal.map((r) => r.code).sort(),
    ['AAAA-BBBB', 'GLOBAL', 'N2']
  );
});

test('Google reads the service list once and the SKUs once per currency', async () => {
  const ctx = context((url) => {
    if (url.includes('/services?')) {
      return { services: [{ displayName: 'Compute Engine', serviceId: 'CE' }] };
    }
    return { skus: [googleSku()] };
  }, { env: { GOOGLE_CLOUD_PRICING_API_KEY: ' key ' } });
  const query = { services: ['Compute Engine'] };
  await google.loadGooglePrices(query, 'europe-west1', 'USD', ctx);
  await google.loadGooglePrices(query, 'europe-west1', 'EUR', ctx);
  await google.loadGooglePrices(query, 'europe-west1', 'EUR', ctx);
  const urls = ctx.calls.map((call) => call.url);
  assert.equal(urls.filter((url) => url.includes('/services?')).length, 1);
  assert.equal(urls.filter((url) => url.includes('/skus?')).length, 2);
  assert.ok(urls.some((url) => url.includes('currencyCode=EUR')));
  for (const call of ctx.calls) {
    assert.equal(call.init.headers['X-Goog-Api-Key'], 'key', 'the trimmed key goes in a header');
    assert.doesNotMatch(call.url, /key/i, 'never in the URL');
  }
});

test('Google reads every service of a renamed product and ignores the missing names', async () => {
  const ctx = context((url) => {
    if (url.includes('/services?')) {
      return {
        services: [
          { displayName: 'Vertex AI', serviceId: 'NEW' },
          { displayName: 'Vertex AI', serviceId: 'DUPLICATE' },
          { displayName: 'Cloud AI Platform', serviceId: 'OLD' },
        ],
      };
    }
    const id = /services\/([^/]+)\/skus/.exec(url)[1];
    return { skus: [googleSku({ skuId: id, description: `${id} core` })] };
  }, { env: { GOOGLE_CLOUD_PRICING_API_KEY: 'k' } });
  const result = await google.loadGooglePrices(
    { services: ['Vertex AI', 'Cloud AI Platform', 'Gone'] },
    'europe-west1',
    'USD',
    ctx
  );
  assert.deepEqual(
    result.rows.map((r) => r.code).sort(),
    ['NEW', 'OLD'],
    'the first id of a display name wins'
  );
});

test('an empty Google page without a list ends the pagination quietly', async () => {
  const ctx = context(() => ({}));
  const services = await google.fetchGoogleServices(ctx, 'k');
  assert.deepEqual(services, {});
  assert.equal(ctx.calls.length, 1);
});
