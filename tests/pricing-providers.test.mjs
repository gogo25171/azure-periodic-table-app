/* tests/pricing-providers.test.mjs
 *
 * The OVHcloud, AWS, Google Cloud and Scaleway price sources, and the parts of
 * the catalogue shared by every provider. No network: each source reads a
 * small fixture of tests/fixtures/pricing/, trimmed from a real answer.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const lib = (...parts) => loadTsModule(path.join(ROOT, 'src', 'lib', ...parts));
const pricing = lib('pricing.ts');
const catalog = lib('price-catalog.ts');
const aws = lib('price-sources', 'aws.ts');
const ovh = lib('price-sources', 'ovh.ts');
const scaleway = lib('price-sources', 'scaleway.ts');
const google = lib('price-sources', 'google.ts');
const { TtlCache } = lib('ttl-cache.ts');

const fixture = (name) =>
  fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'pricing', name), 'utf8');

/**
 * A fetch double answering by URL: `routes` maps a substring of the URL to a
 * body (string or object) or to a function returning a Response.
 */
function routedFetch(routes) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url, headers: init.headers ?? {} });
    const match = Object.keys(routes).find((part) => url.includes(part));
    if (!match) return new Response('not found', { status: 404 });
    const answer = routes[match];
    if (typeof answer === 'function') return answer(url);
    return new Response(typeof answer === 'string' ? answer : JSON.stringify(answer), {
      status: 200,
    });
  };
  return { impl, calls };
}

const options = (fetchImpl, env = {}) => ({
  fetchImpl,
  env,
  cache: new TtlCache(),
  datasets: new TtlCache(),
  now: () => new Date('2026-12-09T08:00:00Z'),
});

/** A ReadableStream answering the text in chunks of `size` characters. */
function chunkedStream(textValue, size) {
  const bytes = new TextEncoder().encode(textValue);
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(offset, offset + size));
      offset += size;
    },
  });
}

async function collect(iterable) {
  const items = [];
  for await (const item of iterable) items.push(item);
  return items;
}

// ---------------------------------------------------------------------------
// Catalogue
// ---------------------------------------------------------------------------

const datasets = {
  azure: lib('..', 'app', 'data', 'azure.ts'),
  aws: lib('..', 'app', 'data', 'aws.ts'),
  google: lib('..', 'app', 'data', 'google.ts'),
  ovh: lib('..', 'app', 'data', 'ovh.ts'),
  scaleway: lib('..', 'app', 'data', 'scaleway.ts'),
};

test('every price mapping and free notice points to a resource of its provider', () => {
  for (const [provider, data] of Object.entries(datasets)) {
    const ids = new Set(data.columns.flatMap((column) => column.items.map((item) => item.id)));
    const mapped = Object.keys(catalog.PRICE_QUERIES[provider]);
    const free = catalog.FREE_RESOURCES[provider];
    for (const id of [...mapped, ...free]) {
      assert.ok(ids.has(id), `${provider}: "${id}" matches no resource`);
    }
    for (const id of free) {
      assert.ok(!mapped.includes(id), `${provider}: "${id}" is both free and mapped`);
    }
    assert.ok(mapped.length > 0, `${provider} has no price mapping`);
  }
});

test('every provider has a source with a valid default region and currencies', () => {
  for (const [provider, source] of Object.entries(catalog.PRICE_SOURCES)) {
    assert.ok(source.regions[source.defaultRegion], `${provider}: bad default region`);
    assert.ok(source.currencies.length > 0, `${provider}: no currency`);
    assert.match(source.calculatorUrl, /^https:\/\//);
    assert.ok(catalog.PRICE_QUERIES[provider], `${provider}: no mapping table`);
  }
  assert.deepEqual(catalog.PRICE_SOURCES.aws.currencies, ['USD']);
  assert.deepEqual(catalog.PRICE_SOURCES.scaleway.currencies, ['EUR']);
});

test('priceProviderOf finds the provider owning a mapped id', () => {
  assert.equal(catalog.priceProviderOf('key-vault'), 'azure');
  assert.equal(catalog.priceProviderOf('aws-s3-bucket'), 'aws');
  assert.equal(catalog.priceProviderOf('gcp-gke'), 'google');
  assert.equal(catalog.priceProviderOf('ovh-gateway'), 'ovh');
  assert.equal(catalog.priceProviderOf('scaleway-instance'), 'scaleway');
  assert.equal(catalog.priceProviderOf('aws-vpc'), undefined, 'free resources are not queried');
  assert.equal(catalog.priceSupport('aws', 'aws-vpc'), 'free');
  assert.equal(catalog.priceSupport('aws', 'aws-lex-bot'), 'none');
});

test('requests are validated against the source of the provider', async () => {
  const { impl, calls } = routedFetch({});
  const opts = options(impl);
  const error = async (request) => (await pricing.resolvePriceRequest(request, opts)).body.error;
  assert.equal(await error({ resourceId: 'aws-s3-bucket', currency: 'EUR' }), 'bad-currency');
  assert.equal(await error({ resourceId: 'aws-s3-bucket', region: 'westeurope' }), 'bad-region');
  assert.equal(await error({ resourceId: 'scaleway-instance', currency: 'USD' }), 'bad-currency');
  assert.equal(await error({ resourceId: 'ovh-gateway', currency: 'USD' }), 'bad-currency');
  assert.equal(await error({ resourceId: 'aws-vpc' }), 'no-mapping');
  assert.equal(calls.length, 0);
});

// ---------------------------------------------------------------------------
// AWS
// ---------------------------------------------------------------------------

test('parseCsvLine honours quotes, doubled quotes and empty fields', () => {
  assert.deepEqual(aws.parseCsvLine('"a","b, c","say ""hi""",,"d"'), [
    'a',
    'b, c',
    'say "hi"',
    '',
    'd',
  ]);
  assert.deepEqual(aws.parseCsvLine('plain,1,'), ['plain', '1', '']);
});

test('csvLines reassembles lines split across chunks and quoted line breaks', async () => {
  const csv = 'one,two\r\n"multi\nline",x\nlast';
  for (const size of [1, 3, 7, 100]) {
    assert.deepEqual(
      await collect(aws.csvLines(chunkedStream(csv, size), 1e6)),
      ['one,two', '"multi\nline",x', 'last'],
      `chunk size ${size}`
    );
  }
});

test('csvLines stops as soon as the body is above the size limit', async () => {
  await assert.rejects(
    collect(aws.csvLines(chunkedStream('x'.repeat(1000), 100), 250)),
    (error) => error instanceof lib('price-sources', 'shared.ts').TooLargeError
  );
});

test('the AWS offer file is filtered to the on-demand, paid rows of the mapping', async () => {
  const query = { offer: 'AWSELB', skuColumn: 'Group', startingAt: ['LoadBalancerUsage'] };
  const lines = aws.csvLines(chunkedStream(fixture('aws-elb-eu-west-3.csv'), 64), 1e6);
  const records = await aws.filterOfferLines(lines, [query]);
  const rows = aws.awsRows(records, query, 'eu-west-3');

  assert.deepEqual(
    rows.map((row) => [row.code, row.unit, row.price]),
    [
      ['LCUUsage', 'LCU-Hrs', 0.0084],
      ['LoadBalancerUsage', '1 Hour', 0.02646],
      ['DataProcessing-Bytes', 'GB', 0.0063],
    ],
    'reservations and free rows are dropped, units and usage types normalized'
  );
  assert.equal(rows[0].sku, 'ELB:Balancer');
  assert.match(rows[1].meter, /Application LoadBalancer-hour/);
  // A Windows checkout turns the fixture's line breaks into CRLF.
  assert.match(rows[2].meter, /Processed by the\r?\nNetwork/, 'a quoted line break is kept');

  const headline = catalog.startingAt(rows, query.startingAt);
  assert.equal(headline.row.code, 'LoadBalancerUsage');
  assert.ok(Math.abs(headline.monthly - 0.02646 * 730) < 1e-9);
});

test('usage types lose their region prefix only', () => {
  assert.equal(aws.usageCode('EUW3-BoxUsage:t3.micro', 'eu-west-3'), 'BoxUsage:t3.micro');
  assert.equal(aws.usageCode('EU-BoxUsage:t3.micro', 'eu-west-1'), 'BoxUsage:t3.micro');
  assert.equal(aws.usageCode('BoxUsage:t3.micro', 'us-east-1'), 'BoxUsage:t3.micro');
  assert.equal(aws.usageCode('VPN-Usage-Hours:ipsec.1', 'us-east-1'), 'VPN-Usage-Hours:ipsec.1');
});

test('resolvePriceRequest reads an AWS offer once for every resource using it', async () => {
  const { impl, calls } = routedFetch({ '/AWSELB/current/eu-west-3/index.csv': fixture('aws-elb-eu-west-3.csv') });
  const opts = options(impl);
  const result = await pricing.resolvePriceRequest({ resourceId: 'aws-load-balancer' }, opts);
  assert.equal(result.status, 200);
  assert.equal(result.body.provider, 'aws');
  assert.equal(result.body.region, 'eu-west-3');
  assert.equal(result.body.currency, 'USD');
  assert.equal(result.body.source, 'AWS Price List Bulk API');
  assert.equal(result.body.rows.length, 3);
  assert.equal(
    calls[0].url,
    'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSELB/current/eu-west-3/index.csv'
  );

  // The same offer for the same region comes from the cache.
  await pricing.resolvePriceRequest({ resourceId: 'aws-load-balancer', region: 'eu-west-3' }, opts);
  assert.equal(calls.length, 1);
});

test('an AWS offer above PRICING_AWS_MAX_OFFER_MB is refused before downloading it', async () => {
  let cancelled = false;
  const { impl } = routedFetch({
    '/AmazonEC2/': () =>
      new Response(
        new ReadableStream({
          cancel() {
            cancelled = true;
          },
        }),
        { status: 200, headers: { 'content-length': String(200 * 1024 * 1024) } }
      ),
  });
  const result = await pricing.resolvePriceRequest(
    { resourceId: 'aws-ec2-instance' },
    options(impl, { PRICING_AWS_MAX_OFFER_MB: '64' })
  );
  assert.deepEqual(result, { status: 502, body: { error: 'too-large' } });
  assert.equal(cancelled, true, 'the body is not read');
  assert.equal(aws.maxOfferBytes({}), 400 * 1024 * 1024);
  assert.equal(aws.maxOfferBytes({ PRICING_AWS_MAX_OFFER_MB: 'lots' }), 400 * 1024 * 1024);
});

test('global AWS services read the aws-other file', async () => {
  const { impl, calls } = routedFetch({ '/aws-other/': fixture('aws-elb-eu-west-3.csv') });
  await pricing.resolvePriceRequest({ resourceId: 'aws-route53-zone' }, options(impl));
  assert.match(calls[0].url, /\/AmazonRoute53\/current\/aws-other\/index\.csv$/);
});

// ---------------------------------------------------------------------------
// OVHcloud
// ---------------------------------------------------------------------------

test('ovhLocation separates the plan from its location variant', () => {
  assert.deepEqual(ovh.ovhLocation('b3-8.consumption'), { base: 'b3-8.consumption', location: 'standard' });
  assert.deepEqual(ovh.ovhLocation('b3-8.consumption.3AZ'), { base: 'b3-8.consumption', location: '3az' });
  assert.deepEqual(ovh.ovhLocation('b3-8.consumption.LZ.EU'), { base: 'b3-8.consumption', location: 'lz.eu' });
  assert.deepEqual(ovh.ovhLocation('storage-standard-3AZ.consumption'), {
    base: 'storage-standard.consumption',
    location: '3az',
  });
  assert.deepEqual(ovh.ovhLocation('d2-2.monthly.postpaid'), { base: 'd2-2.monthly.postpaid', location: 'standard' });
});

test('the OVHcloud catalog becomes hourly and monthly rows per location', () => {
  const prices = ovh.normalizeOvhCatalog(JSON.parse(fixture('ovh-cloud-catalog.json')));
  assert.ok(!prices.some((entry) => entry.planCode === 'certification.hds.2018'), 'installation fees are dropped');

  const query = catalog.PRICE_QUERIES.ovh['ovh-public-cloud-instance'];
  const standard = ovh.ovhRows(prices, query, 'standard');
  assert.deepEqual(
    standard.map((row) => [row.code, row.unit, row.price]),
    [
      ['d2-2.consumption', '1 Hour', 0.0099],
      ['d2-2.monthly.postpaid', '1 Month', 5.71],
    ],
    'GPU plans (t1-) and 3-AZ variants are not in the 1-AZ list'
  );
  const headline = catalog.startingAt(standard, query.startingAt);
  assert.equal(headline.row.code, 'd2-2.monthly.postpaid');
  assert.equal(headline.estimated, false);

  assert.deepEqual(
    ovh.ovhRows(prices, query, '3az').map((row) => row.code),
    ['b3-8.consumption.3AZ']
  );
  const storage = ovh.ovhRows(prices, catalog.PRICE_QUERIES.ovh['ovh-object-storage'], '3az');
  assert.equal(storage[0].unit, '1 GB/Hour');
  assert.equal(storage[0].price, 0.00001917);

  const mks = ovh.ovhRows(prices, catalog.PRICE_QUERIES.ovh['ovh-managed-kubernetes'], 'standard');
  assert.equal(mks[0].product, 'Managed Kubernetes Service - Standard', 'the #REGION# token is removed');
});

test('OVHcloud currencies map to subsidiaries and share one catalog per currency', async () => {
  const { impl, calls } = routedFetch({ 'order/catalog/public/cloud': fixture('ovh-cloud-catalog.json') });
  const opts = options(impl);
  const first = await pricing.resolvePriceRequest({ resourceId: 'ovh-public-cloud-instance' }, opts);
  assert.equal(first.status, 200);
  assert.equal(first.body.currency, 'EUR');
  assert.match(calls[0].url, /ovhSubsidiary=FR$/);
  await pricing.resolvePriceRequest({ resourceId: 'ovh-kube-node-pool' }, opts);
  assert.equal(calls.length, 1, 'one catalog serves every OVHcloud resource');
  await pricing.resolvePriceRequest({ resourceId: 'ovh-gateway', currency: 'GBP' }, opts);
  assert.match(calls[1].url, /ovhSubsidiary=GB$/);
});

// ---------------------------------------------------------------------------
// Scaleway
// ---------------------------------------------------------------------------

test('the Scaleway catalog is reduced to sold products, per region', () => {
  const products = scaleway.normalizeScalewayProducts(JSON.parse(fixture('scaleway-products.json')).products);
  assert.ok(!products.some((product) => product.product === 'VC1-S'), 'retired products are dropped');
  const nano = products.find((product) => product.product === 'PLAY2-NANO');
  assert.equal(nano.region, 'fr-par');
  assert.equal(nano.label, 'PLAY2-NANO');
  assert.equal(nano.code, '/instance/server/play2_nano');
  assert.equal(nano.hardware, '2 vCPU, 4 GiB');
  assert.equal(nano.unit, '1 Hour');
  assert.equal(nano.price, 0.02754);

  const rows = scaleway.scalewayRows(products, catalog.PRICE_QUERIES.scaleway['scaleway-instance'], 'fr-par');
  assert.deepEqual(
    rows.map((row) => row.product),
    ['PLAY2-NANO'],
    'zones of one region collapse, GPU sizes and other regions are left out'
  );
  const storage = scaleway.scalewayRows(products, catalog.PRICE_QUERIES.scaleway['scaleway-object-storage'], 'fr-par');
  assert.equal(storage[0].unit, '1 GB');
});

test('Scaleway pages are read once for every resource', async () => {
  const page = JSON.parse(fixture('scaleway-products.json'));
  const { impl, calls } = routedFetch({ 'public-catalog/products': page });
  const opts = options(impl);
  const instance = await pricing.resolvePriceRequest({ resourceId: 'scaleway-instance' }, opts);
  assert.equal(instance.status, 200);
  assert.equal(instance.body.currency, 'EUR');
  assert.equal(instance.body.region, 'fr-par');
  assert.equal(instance.body.startingAt.row.product, 'PLAY2-NANO');
  assert.equal(instance.body.startingAt.estimated, true);
  assert.equal(instance.body.fetchedAt, '2026-12-09T08:00:00.000Z');
  await pricing.resolvePriceRequest({ resourceId: 'scaleway-object-storage' }, opts);
  assert.equal(calls.length, 1, 'total_count reached on the first page, one catalog for both');
  assert.match(calls[0].url, /page_size=1000&page=1$/);
});

// ---------------------------------------------------------------------------
// Google Cloud
// ---------------------------------------------------------------------------

test('without GOOGLE_CLOUD_PRICING_API_KEY the Google sheets are not configured', async () => {
  const { impl, calls } = routedFetch({});
  const result = await pricing.resolvePriceRequest({ resourceId: 'gcp-gke' }, options(impl));
  assert.deepEqual(result, { status: 404, body: { error: 'not-configured' } });
  assert.equal(calls.length, 0);
});

test('the Cloud Billing Catalog is read with the key in a header, filtered by region', async () => {
  const { impl, calls } = routedFetch({
    '/v1/services?': JSON.parse(fixture('google-services.json')),
    '/services/CCD8-9BF1-090E/skus': JSON.parse(fixture('google-skus-gke.json')),
  });
  const result = await pricing.resolvePriceRequest(
    { resourceId: 'gcp-gke', region: 'europe-west1', currency: 'EUR' },
    options(impl, { GOOGLE_CLOUD_PRICING_API_KEY: 'test-key' })
  );
  assert.equal(result.status, 200);
  assert.deepEqual(
    result.body.rows.map((row) => [row.meter, row.price]),
    [
      ['Autopilot Pod mCPU Requests (europe-west1)', 0.000041],
      ['Regional Kubernetes Clusters', 0.092],
    ],
    'Spot SKUs and other regions are left out, global SKUs kept'
  );
  assert.equal(result.body.rows[1].unit, '1 Hour');
  for (const call of calls) {
    assert.ok(!call.url.includes('test-key'), 'the key never appears in a URL');
    assert.equal(call.headers['X-Goog-Api-Key'], 'test-key');
  }
  assert.match(calls[1].url, /currencyCode=EUR/);
});

test('normalizeGoogleSkus reads tiered rates in units and nanos', () => {
  const [sku] = google.normalizeGoogleSkus([
    {
      skuId: 'X',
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
    { skuId: 'broken' },
  ]);
  assert.equal(sku.unit, '1 gibibyte month');
  assert.deepEqual(sku.tiers, [
    { start: 0, price: 0 },
    { start: 5, price: 0.02 },
  ]);
});
