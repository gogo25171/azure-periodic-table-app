/* tests/pricing-sources.test.mjs
 *
 * Edge cases of every price source and of the shared plumbing: missing or
 * malformed prices, unknown SKUs, units and currencies, the cache lifetime,
 * API errors and timeouts. No network: fetch is always a double.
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
const { TtlCache } = lib('ttl-cache.ts');

const fixture = (name) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'pricing', name), 'utf8'));

/** A clock the tests move by hand. */
function clock(start = Date.parse('2026-12-09T08:00:00Z')) {
  let now = start;
  return {
    ms: () => now,
    date: () => new Date(now),
    advance: (ms) => {
      now += ms;
    },
  };
}

/** Source context with a fetch double answering `answer(url, init)`. */
function context(answer, { env = {}, ttlMs = 60_000, time = clock() } = {}) {
  const calls = [];
  return {
    calls,
    time,
    fetchImpl: async (url, init = {}) => {
      calls.push({ url, init });
      const value = await answer(url, init, calls.length);
      if (value instanceof Response) return value;
      return new Response(JSON.stringify(value), { status: 200 });
    },
    env,
    datasets: new TtlCache({ now: time.ms }),
    ttlMs,
    now: time.date,
  };
}

const requestOptions = (fetchImpl, extra = {}) => ({
  fetchImpl,
  env: {},
  cache: new TtlCache(),
  datasets: new TtlCache(),
  now: () => new Date('2026-12-09T08:00:00Z'),
  ...extra,
});

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

test('moneyValue reads units and nanos, in strings or numbers', () => {
  assert.equal(shared.moneyValue({ units: '2', nanos: 730000000 }), 2.73);
  assert.equal(shared.moneyValue({ units: 0, nanos: 49000 }), 0.000049);
  assert.equal(shared.moneyValue({ nanos: 500000000 }), 0.5);
  assert.equal(shared.moneyValue({ units: '3' }), 3);
  assert.ok(Number.isNaN(shared.moneyValue(null)));
  assert.ok(Number.isNaN(shared.moneyValue('1.5')));
});

test('includesAny is case-insensitive and false without words', () => {
  assert.equal(shared.includesAny('Standard Storage Belgium', ['storage']), true);
  assert.equal(shared.includesAny('Standard Storage Belgium', ['Archive', 'Nearline']), false);
  assert.equal(shared.includesAny('anything', undefined), false);
  assert.equal(shared.includesAny('anything', []), false);
  assert.equal(shared.text(42), '');
  assert.equal(shared.text('x'), 'x');
});

test('fetchJson sends a timeout signal and rejects a non-2xx answer', async () => {
  const ok = context(() => ({ hello: 'world' }));
  assert.deepEqual(await shared.fetchJson(ok, 'https://example.test/a', 'the test API'), {
    hello: 'world',
  });
  const { init } = ok.calls[0];
  assert.ok(init.signal instanceof AbortSignal, 'every upstream call has a timeout');
  assert.equal(init.cache, 'no-store');
  assert.equal(init.headers.accept, 'application/json');

  const failing = context(() => new Response('{}', { status: 503 }));
  await assert.rejects(shared.fetchJson(failing, 'https://example.test/b', 'the test API'), /the test API answered 503/);
});

test('cachedDataset loads once per TTL and keeps the time it was read', async () => {
  let loads = 0;
  const ctx = context(() => ({}), { ttlMs: 1000 });
  const load = async () => ++loads;

  const first = await shared.cachedDataset(ctx, 'key', load);
  assert.deepEqual(first, { value: 1, fetchedAt: '2026-12-09T08:00:00.000Z' });
  ctx.time.advance(999);
  assert.deepEqual(await shared.cachedDataset(ctx, 'key', load), first, 'still fresh');
  ctx.time.advance(1);
  const second = await shared.cachedDataset(ctx, 'key', load);
  assert.equal(second.value, 2, 'expired after the TTL');
  assert.equal(second.fetchedAt, '2026-12-09T08:00:01.000Z');
});

test('TtlCache drops a rejected load and lets the next call retry', async () => {
  const cache = new TtlCache();
  await assert.rejects(cache.getOrLoad('k', async () => Promise.reject(new Error('down')), 1000));
  assert.equal(await cache.getOrLoad('k', async () => 'up', 1000), 'up');
  cache.clear();
  assert.equal(cache.size, 0);
});

// ---------------------------------------------------------------------------
// Catalogue helpers
// ---------------------------------------------------------------------------

test('sortRows and uniqueRows order and de-duplicate rows', () => {
  const row = (product, sku, meter, price, tier = 0) => ({
    product,
    sku,
    meter,
    unit: '1 Hour',
    price,
    tierMinimumUnits: tier,
  });
  const rows = catalog.sortRows(
    catalog.uniqueRows([
      row('B', 'x', 'm', 1),
      row('A', 'size10', 'm', 1),
      row('A', 'size2', 'm', 1),
      row('A', 'size2', 'm', 1),
      row('A', 'size2', 'm', 0.5, 100),
    ])
  );
  assert.deepEqual(
    rows.map((entry) => `${entry.product}/${entry.sku}/${entry.tierMinimumUnits}`),
    ['A/size2/0', 'A/size2/100', 'A/size10/0', 'B/x/0'],
    'numeric-aware order, duplicates removed, tiers kept'
  );
});

test('priceQueryFor ignores inherited keys and unknown providers', () => {
  assert.equal(catalog.priceQueryFor('azure', 'toString'), undefined);
  assert.equal(catalog.priceQueryFor('oracle', 'key-vault'), undefined);
  assert.ok(catalog.priceQueryFor('azure', 'key-vault'));
  assert.equal(catalog.priceSupport('oracle', 'anything'), 'none');
  assert.equal(catalog.isPriceCurrency('EUR', 'azure'), true);
  assert.equal(catalog.isPriceCurrency('EUR', 'aws'), false);
  assert.equal(catalog.isPriceCurrency(12, 'azure'), false);
  assert.ok(catalog.PRICE_CURRENCIES.includes('GBP'));
  assert.ok(catalog.PRICE_MAPPED_IDS.aws.includes('aws-vpc'), 'free resources count as covered');
});

test('startingAt ignores free rows, usage units and unknown base meters', () => {
  const row = (meter, price, unit) => ({ product: 'P', sku: '', meter, unit, price, tierMinimumUnits: 0 });
  const rows = [row('Free', 0, '1 Hour'), row('Per GB', 0.01, '1 GB/Month'), row('Daily', 1, '1/Day')];
  assert.equal(catalog.startingAt(rows, ['Free', 'Per GB']), undefined);
  const daily = catalog.startingAt(rows, 'all');
  assert.equal(daily.monthly, 30);
  assert.equal(daily.estimated, true);
  assert.equal(catalog.startingAt(rows, ['Unknown meter']), undefined);
});

// ---------------------------------------------------------------------------
// Azure
// ---------------------------------------------------------------------------

test('the Azure fixture becomes sorted rows in the currency asked', async () => {
  const ctx = context(() => fixture('azure-key-vault.json'));
  const query = catalog.AZURE_PRICE_QUERIES['key-vault'];
  const { rows, fetchedAt } = await azure.loadAzurePrices(query, 'westeurope', 'EUR', ctx);
  assert.equal(fetchedAt, '2026-12-09T08:00:00.000Z');
  assert.equal(rows.length, 4);
  assert.ok(rows.every((row) => row.product === 'Key Vault' && row.sku === 'Premium'));
  assert.deepEqual(
    rows.map((row) => row.meter),
    [...rows.map((row) => row.meter)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  );
  const url = new URL(ctx.calls[0].url);
  assert.equal(url.searchParams.get('currencyCode'), 'EUR');
  assert.match(url.searchParams.get('$filter'), /productName eq 'Key Vault'/);
});

test('Azure items without a usable price are dropped', () => {
  const rows = azure.normalizeAzureItems(
    [
      { retailPrice: -1, meterName: 'Negative' },
      { retailPrice: Infinity, meterName: 'Infinite' },
      { meterName: 'Missing' },
      { retailPrice: 0, meterName: 'Free', unitOfMeasure: '1 Hour' },
    ],
    { serviceName: 'Test' }
  );
  assert.deepEqual(rows.map((row) => row.meter), ['Free']);
  assert.equal(rows[0].product, '', 'missing text fields become empty strings');
});

test('an Azure timeout is reported as upstream-error, not thrown', async () => {
  const timeout = async () => {
    throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  };
  const result = await pricing.resolvePriceRequest({ resourceId: 'key-vault' }, requestOptions(timeout));
  assert.deepEqual(result, { status: 502, body: { error: 'upstream-error' } });
});

test('an Azure answer with an error status is reported as upstream-error', async () => {
  const result = await pricing.resolvePriceRequest(
    { resourceId: 'key-vault' },
    requestOptions(async () => new Response('busy', { status: 429 }))
  );
  assert.equal(result.body.error, 'upstream-error');
});

test('price sheets expire with PRICING_CACHE_TTL_SECONDS', async () => {
  const time = clock();
  let calls = 0;
  const opts = requestOptions(
    async () => {
      calls += 1;
      return new Response(JSON.stringify(fixture('azure-key-vault.json')));
    },
    { cache: new TtlCache({ now: time.ms }), env: { PRICING_CACHE_TTL_SECONDS: '60' } }
  );
  await pricing.resolvePriceRequest({ resourceId: 'key-vault' }, opts);
  time.advance(59_000);
  await pricing.resolvePriceRequest({ resourceId: 'key-vault' }, opts);
  assert.equal(calls, 1, 'served from the cache within the TTL');
  time.advance(1_000);
  await pricing.resolvePriceRequest({ resourceId: 'key-vault' }, opts);
  assert.equal(calls, 2, 'read again once expired');

  const uncached = { ...opts, cache: new TtlCache(), env: { PRICING_CACHE_TTL_SECONDS: '0' } };
  await pricing.resolvePriceRequest({ resourceId: 'key-vault' }, uncached);
  await pricing.resolvePriceRequest({ resourceId: 'key-vault' }, uncached);
  assert.equal(calls, 4, 'a zero TTL disables the cache');
});

test('a price sheet keeps at most MAX_PRICE_ROWS rows and counts the others', async () => {
  const items = Array.from({ length: catalog.MAX_PRICE_ROWS + 5 }, (_, index) => ({
    retailPrice: 1,
    unitOfMeasure: '1 Hour',
    productName: 'P',
    skuName: 'S',
    meterName: `Meter ${index}`,
    tierMinimumUnits: 0,
  }));
  const result = await pricing.resolvePriceRequest(
    { resourceId: 'function-app' },
    requestOptions(async () => new Response(JSON.stringify({ Items: items })))
  );
  assert.equal(result.body.rows.length, catalog.MAX_PRICE_ROWS);
  assert.equal(result.body.totalRows, catalog.MAX_PRICE_ROWS + 5);
});

// ---------------------------------------------------------------------------
// AWS
// ---------------------------------------------------------------------------

test('awsUnit names time units and keeps the others as published', () => {
  assert.equal(aws.awsUnit('Hrs'), '1 Hour');
  assert.equal(aws.awsUnit('hours'), '1 Hour');
  assert.equal(aws.awsUnit('Mo'), '1 Month');
  assert.equal(aws.awsUnit('Days'), '1 Day');
  assert.equal(aws.awsUnit('GB-Mo'), 'GB-Mo');
  assert.equal(aws.awsUnit('Requests'), 'Requests');
});

test('matchesAwsQuery needs an on-demand paid row passing every filter', () => {
  const record = {
    TermType: 'OnDemand',
    PricePerUnit: '0.1',
    PriceDescription: '$0.10 per On Demand Linux t3.micro Instance Hour',
    'Instance Type': 't3.micro',
  };
  const query = { offer: 'AmazonEC2', where: { 'Instance Type': ['t3.micro'] } };
  assert.equal(aws.matchesAwsQuery(record, query), true);
  assert.equal(aws.matchesAwsQuery({ ...record, TermType: 'Reserved' }, query), false);
  assert.equal(aws.matchesAwsQuery({ ...record, PricePerUnit: '' }, query), false, 'missing price');
  assert.equal(aws.matchesAwsQuery({ ...record, PricePerUnit: '0' }, query), false, 'free row');
  assert.equal(aws.matchesAwsQuery({ ...record, 'Instance Type': 'x9.huge' }, query), false, 'unknown SKU');
  assert.equal(aws.matchesAwsQuery(record, { ...query, descriptionIncludes: ['windows'] }), false);
  assert.equal(aws.matchesAwsQuery(record, { ...query, excludeDescriptions: ['linux'] }), false);
});

test('an AWS offer file without a header line is rejected', async () => {
  async function* lines() {
    yield '"FormatVersion","v1.0"';
    yield '"A","B"';
  }
  await assert.rejects(aws.filterOfferLines(lines(), [{ offer: 'X' }]), /no header line/);
});

test('an AWS offer that is missing or unreachable is an upstream error', async () => {
  const missing = await pricing.resolvePriceRequest(
    { resourceId: 'aws-sqs-queue' },
    requestOptions(async () => new Response('NoSuchKey', { status: 404 }))
  );
  assert.deepEqual(missing, { status: 502, body: { error: 'upstream-error' } });

  const offline = await pricing.resolvePriceRequest(
    { resourceId: 'aws-sqs-queue' },
    requestOptions(async () => {
      throw new TypeError('fetch failed');
    })
  );
  assert.equal(offline.body.error, 'upstream-error');
  assert.equal(aws.offerUrl('AmazonS3', 'eu-west-3'), `${aws.AWS_OFFERS_URL}/AmazonS3/current/eu-west-3/index.csv`);
});

// ---------------------------------------------------------------------------
// OVHcloud
// ---------------------------------------------------------------------------

test('normalizeOvhCatalog rejects an answer without addons and skips broken plans', () => {
  assert.throws(() => ovh.normalizeOvhCatalog({}), /no addons array/);
  assert.throws(() => ovh.normalizeOvhCatalog(null), /no addons array/);
  const prices = ovh.normalizeOvhCatalog({
    addons: [
      null,
      { planCode: 'no-pricings' },
      { planCode: 'bad-price.consumption', pricings: [{ capacities: ['consumption'], price: 'n/a' }] },
      {
        planCode: 'data-processing-job.core.minute.consumption',
        invoiceName: 'Per minute usage for Data Processing core on region #REGION#',
        pricings: [{ capacities: ['consumption'], description: 'price for one minute', price: 110000 }],
      },
      {
        planCode: 'dataplatform.lakehouse-manager-query.unit.consumption',
        invoiceName: 'Data Platform TB scanned',
        pricings: [{ capacities: ['consumption'], description: 'price for one unit', price: 547000000 }],
      },
    ],
  });
  assert.deepEqual(
    prices.map((entry) => [entry.planCode, entry.period, entry.price, entry.name]),
    [
      ['data-processing-job.core.minute.consumption', 'Minute', 0.0011, 'Data Processing core'],
      ['dataplatform.lakehouse-manager-query.unit.consumption', 'Unit', 5.47, 'Data Platform TB scanned'],
    ]
  );
});

test('OVHcloud has no subsidiary for an unsupported currency, and reports API errors', async () => {
  const ctx = context(() => ({ addons: [] }));
  await assert.rejects(
    ovh.loadOvhPrices(catalog.PRICE_QUERIES.ovh['ovh-gateway'], 'standard', 'USD', ctx),
    /no OVHcloud subsidiary/
  );
  const down = await pricing.resolvePriceRequest(
    { resourceId: 'ovh-gateway' },
    requestOptions(async () => new Response('{}', { status: 500 }))
  );
  assert.equal(down.body.error, 'upstream-error');
  assert.deepEqual(ovh.OVH_SUBSIDIARIES, { EUR: 'FR', GBP: 'GB' });
});

test('an OVHcloud plan code that matches nothing gives an empty sheet, not an error', async () => {
  const result = await pricing.resolvePriceRequest(
    { resourceId: 'ovh-gateway', region: '3az' },
    requestOptions(async () => new Response(JSON.stringify({ addons: [] })))
  );
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.rows, []);
  assert.equal(result.body.startingAt, undefined);
});

// ---------------------------------------------------------------------------
// Scaleway
// ---------------------------------------------------------------------------

test('fetchScalewayCatalog follows the pages up to total_count', async () => {
  const product = (index) => ({
    sku: `/instance/server/x${index}/fr-par-1`,
    product_category: 'Instance',
    product: `X${index}`,
    description: `X${index} - fr-par-1 (1€ per hour)`,
    locality: { zone: 'fr-par-1' },
    price: { retail_price: { units: 1, nanos: 0 } },
    unit_of_measure: { unit: 'hour', size: 1 },
    status: 'general_availability',
  });
  const firstPage = Array.from({ length: 1000 }, (_, index) => product(index));
  const ctx = context((url, _init, call) => ({
    total_count: 1001,
    products: call === 1 ? firstPage : [product(1000)],
  }));
  const products = await scaleway.fetchScalewayCatalog(ctx);
  assert.equal(products.length, 1001);
  assert.equal(ctx.calls.length, 2);
  assert.match(ctx.calls[1].url, /page=2$/);
});

test('the Scaleway catalog rejects an answer without products and skips unpriced ones', async () => {
  await assert.rejects(scaleway.fetchScalewayCatalog(context(() => ({ items: [] }))), /no products array/);
  const products = scaleway.normalizeScalewayProducts([
    null,
    { product: 'No price', status: 'general_availability' },
    {
      product: 'Domain migration',
      product_category: 'Domains and DNS',
      description: 'Domain migration - global (0€)',
      locality: { global: {} },
      price: { retail_price: { units: 0, nanos: 0 } },
      unit_of_measure: { unit: 'request', size: 100 },
      sku: '/network/domain/migration/global',
      status: 'end_of_life',
    },
    {
      product: 'Dedibox',
      product_category: 'Dedibox',
      description: 'Dedibox - fr-par-dc3 (10€ per month)',
      locality: { datacenter: 'fr-par-dc3' },
      price: { retail_price: { units: 10 } },
      unit_of_measure: { unit: 'month', size: 1 },
      sku: '/dedibox/core/fr-par-dc3',
      status: 'general_availability',
    },
    {
      product: 'Zone',
      product_category: 'Domains and DNS',
      description: 'Internal zone - global (0.007€ per hour)',
      locality: { global: true },
      price: { retail_price: { units: 0, nanos: 7000000 } },
      unit_of_measure: { unit: 'vcpu_s', size: 60 },
      sku: '/network/domain/dns/internal-zone',
      status: 'public_beta',
    },
  ]);
  assert.deepEqual(
    products.map((entry) => [entry.product, entry.region, entry.unit, entry.label]),
    [
      ['Dedibox', 'fr-par', '1 Month', 'Dedibox - fr-par-dc3'],
      ['Zone', 'global', '60 vCPU-second', 'Internal zone'],
    ],
    'no price and end-of-life products are dropped; datacenters map to their region'
  );
  const rows = scaleway.scalewayRows(products, { categories: ['Domains and DNS'] }, 'nl-ams');
  assert.equal(rows.length, 1, 'global products apply to every region');
});

// ---------------------------------------------------------------------------
// Google Cloud
// ---------------------------------------------------------------------------

test('googleApiKey trims the variable and treats blank as missing', () => {
  assert.equal(google.googleApiKey({}), undefined);
  assert.equal(google.googleApiKey({ GOOGLE_CLOUD_PRICING_API_KEY: '   ' }), undefined);
  assert.equal(google.googleApiKey({ GOOGLE_CLOUD_PRICING_API_KEY: ' abc ' }), 'abc');
});

test('the Google service list follows nextPageToken', async () => {
  const ctx = context((url) =>
    url.includes('pageToken=next')
      ? { services: [{ displayName: 'BigQuery', serviceId: '24E6-581D-38E5' }] }
      : { services: [{ displayName: 'Compute Engine', serviceId: '6F81-5844-456A' }], nextPageToken: 'next' }
  );
  const ids = await google.fetchGoogleServices(ctx, 'key');
  assert.deepEqual(ids, { 'Compute Engine': '6F81-5844-456A', BigQuery: '24E6-581D-38E5' });
  assert.equal(ctx.calls.length, 2);
});

test('Google reports an unknown service and a malformed answer as upstream errors', async () => {
  const env = { GOOGLE_CLOUD_PRICING_API_KEY: 'key' };
  const unknown = await pricing.resolvePriceRequest(
    { resourceId: 'gcp-gke' },
    requestOptions(async () => new Response(JSON.stringify({ services: [] })), { env })
  );
  assert.equal(unknown.body.error, 'upstream-error', 'no service with that display name');

  const ctx = context(() => ({ skus: 'oops' }), { env });
  await assert.rejects(google.fetchGoogleSkus(ctx, 'key', 'ID', 'EUR'), /no skus array/);

  const denied = await pricing.resolvePriceRequest(
    { resourceId: 'gcp-gke' },
    requestOptions(async () => new Response('{"error":{"code":403}}', { status: 403 }), { env })
  );
  assert.equal(denied.body.error, 'upstream-error', 'a rejected key is an outage, not a crash');
});

test('googleRows keeps one row per tier and drops SKUs without a price', () => {
  const skus = google.normalizeGoogleSkus([
    { skuId: 'no-pricing', description: 'Broken', category: {}, serviceRegions: ['global'] },
    {
      skuId: 'tiered',
      description: 'Standard Storage Belgium',
      category: { resourceGroup: 'RegionalStorage', usageType: 'OnDemand' },
      serviceRegions: ['europe-west1'],
      pricingInfo: [
        {
          pricingExpression: {
            usageUnit: 'GiBy.mo',
            usageUnitDescription: 'gibibyte month',
            tieredRates: [
              { startUsageAmount: 0, unitPrice: { units: '0', nanos: 0 } },
              { startUsageAmount: 5, unitPrice: { units: '0', nanos: 20000000 } },
            ],
          },
        },
      ],
    },
  ]);
  assert.equal(skus.length, 1);
  const rows = google.googleRows(skus, { services: ['Cloud Storage'] }, 'europe-west1');
  assert.deepEqual(rows.map((row) => row.tierMinimumUnits), [0, 5]);
  assert.deepEqual(google.googleRows(skus, { services: ['Cloud Storage'] }, 'us-east1'), []);
});
