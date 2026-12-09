/* src/lib/price-sources/aws.ts
 *
 * AWS Price List Bulk API: one public CSV offer file per service and region,
 * no key. Most files weigh a few kB to a few MB, but AmazonEC2 (instances,
 * EBS volumes, NAT gateways) weighs 170 to 300 MB per region. Files are
 * streamed line by line, and only the on-demand rows one of the queries of
 * the offer can use are kept in memory, once per cache lifetime.
 * PRICING_AWS_MAX_OFFER_MB bounds what the server agrees to download (400 MB
 * by default, enough for AmazonEC2 in every offered region; 64 leaves
 * AmazonEC2 out). Streaming the 170 MB Paris file takes about ten seconds.
 *
 * The Price List Query API would answer with a few rows instead, but it needs
 * signed AWS credentials, which this public, keyless feature avoids.
 */

import {
  HOURS_PER_MONTH,
  TooLargeError,
  cachedDataset,
  includesAny,
  monthlyFactor,
  sortRows,
  uniqueRows,
  type Env,
  type PriceRow,
  type SourceContext,
  type SourceResult,
} from './shared';

/** How to filter one offer file for one resource. */
export type AwsPriceQuery = {
  /** Offer code of the Price List (AmazonEC2, AmazonS3, AWSLambda...). */
  offer: string;
  /** The service is priced in the "aws-other" file instead of per region. */
  global?: boolean;
  /** Column → accepted values (exact match). */
  where?: Record<string, string[]>;
  /** Only the rows whose PriceDescription contains one of these (case-insensitive). */
  descriptionIncludes?: string[];
  /** Drops the rows whose PriceDescription contains one of these (case-insensitive). */
  excludeDescriptions?: string[];
  /** Column shown under the product name (instance type, storage class...). */
  skuColumn?: string;
};

export const AWS_OFFERS_URL = 'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws';

/** Prefix of the usage types of each region ("EUW3-BoxUsage:t3.micro"). */
export const AWS_USAGE_PREFIXES: Record<string, string> = {
  'eu-west-3': 'EUW3-',
  'eu-west-1': 'EU-',
  'eu-central-1': 'EUC1-',
  'eu-west-2': 'EUW2-',
  'eu-north-1': 'EUN1-',
  'us-east-1': 'USE1-',
  'us-east-2': 'USE2-',
  'us-west-2': 'USW2-',
  'ca-central-1': 'CAN1-',
  'sa-east-1': 'SAE1-',
  'ap-southeast-1': 'APS1-',
  'ap-northeast-1': 'APN1-',
  'ap-south-1': 'APS3-',
  'ap-southeast-2': 'APS2-',
};

/** Region of the files of global services (Route 53, Global Accelerator...). */
export const AWS_GLOBAL_REGION = 'aws-other';

const DEFAULT_MAX_OFFER_MB = 400;
/** A 300 MB file can take a while on a modest link. */
const DOWNLOAD_TIMEOUT_MS = 180_000;

/** Columns every row keeps, whatever the mapping. */
const CORE_COLUMNS = [
  'TermType',
  'PriceDescription',
  'Unit',
  'PricePerUnit',
  'StartingRange',
  'Product Family',
  'usageType',
];

export type AwsRecord = Record<string, string>;

/** Largest offer file accepted, in bytes, from PRICING_AWS_MAX_OFFER_MB. */
export function maxOfferBytes(env: Env): number {
  const raw = env.PRICING_AWS_MAX_OFFER_MB?.trim();
  const megabytes = raw ? Number(raw) : DEFAULT_MAX_OFFER_MB;
  const value = Number.isFinite(megabytes) && megabytes > 0 ? megabytes : DEFAULT_MAX_OFFER_MB;
  return value * 1024 * 1024;
}

export function offerUrl(offer: string, region: string): string {
  return `${AWS_OFFERS_URL}/${encodeURIComponent(offer)}/current/${encodeURIComponent(region)}/index.csv`;
}

/** Splits one CSV line, honouring quotes and doubled quotes. */
export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"') {
        if (line[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      fields.push(field);
      field = '';
    } else {
      field += char;
    }
  }
  fields.push(field);
  return fields;
}

/** True when the line has an odd number of quotes, i.e. a field goes on. */
const openQuote = (line: string) => (line.split('"').length - 1) % 2 === 1;

/**
 * Reads a CSV body line by line without holding it in memory, failing as soon
 * as more than `maxBytes` came in.
 */
export async function* csvLines(
  body: ReadableStream<Uint8Array>,
  maxBytes: number
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (value) {
        received += value.byteLength;
        if (received > maxBytes) throw new TooLargeError('the offer file is above the size limit');
        buffer += decoder.decode(value, { stream: true });
      }
      if (done) buffer += decoder.decode();

      let start = 0;
      for (;;) {
        const end = buffer.indexOf('\n', start);
        if (end < 0) break;
        let line = buffer.slice(start, end);
        // A quoted field holding a line break goes on to the next line.
        if (openQuote(line)) {
          const next = buffer.indexOf('\n', end + 1);
          if (next < 0) break;
          line = buffer.slice(start, next);
          start = next + 1;
        } else {
          start = end + 1;
        }
        yield line.endsWith('\r') ? line.slice(0, -1) : line;
      }
      buffer = buffer.slice(start);
      if (done) break;
    }
    if (buffer) yield buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer;
  } finally {
    reader.releaseLock();
    if (received > maxBytes) await body.cancel().catch(() => undefined);
  }
}

/** True when the record passes the column and description filters of the mapping. */
export function matchesAwsQuery(record: AwsRecord, query: AwsPriceQuery): boolean {
  if (record.TermType !== 'OnDemand') return false;
  const price = Number(record.PricePerUnit);
  if (!Number.isFinite(price) || price <= 0) return false;
  for (const [column, values] of Object.entries(query.where ?? {})) {
    if (!values.includes(record[column] ?? '')) return false;
  }
  const description = record.PriceDescription ?? '';
  if (query.descriptionIncludes && !includesAny(description, query.descriptionIncludes)) {
    return false;
  }
  return !includesAny(description, query.excludeDescriptions);
}

/** Columns the mappings of one offer read. */
function columnsFor(queries: AwsPriceQuery[]): string[] {
  const columns = new Set(CORE_COLUMNS);
  for (const query of queries) {
    Object.keys(query.where ?? {}).forEach((column) => columns.add(column));
    if (query.skuColumn) columns.add(query.skuColumn);
  }
  return [...columns];
}

/**
 * Keeps the records of an offer file that at least one of the queries can use,
 * reduced to the columns they read. The first lines of the file are metadata
 * (format version, publication date...): the header is the line starting
 * with "SKU".
 */
export async function filterOfferLines(
  lines: AsyncIterable<string>,
  queries: AwsPriceQuery[]
): Promise<AwsRecord[]> {
  const columns = columnsFor(queries);
  const records: AwsRecord[] = [];
  let header: string[] | null = null;
  let indexes: [string, number][] = [];

  for await (const line of lines) {
    if (!header) {
      if (line.startsWith('"SKU"') || line.startsWith('SKU,')) {
        header = parseCsvLine(line);
        indexes = columns
          .map((column): [string, number] => [column, header!.indexOf(column)])
          .filter(([, index]) => index >= 0);
      }
      continue;
    }
    // Cheap pre-filter before the full parse: most rows are reservations.
    if (!line.includes('OnDemand')) continue;
    const fields = parseCsvLine(line);
    const record: AwsRecord = {};
    for (const [column, index] of indexes) record[column] = fields[index] ?? '';
    if (queries.some((query) => matchesAwsQuery(record, query))) records.push(record);
  }

  if (!header) throw new Error('the offer file has no header line');
  return records;
}

/**
 * "Hrs", "Hours", "hour" → "1 Hour"; "Day" → "1 Day"; "Mo", "Months" →
 * "1 Month"; any other unit (usage-based, or a quantity such as "100 Hours")
 * as published, so the price keeps the unit it applies to.
 */
export function awsUnit(unit: string): string {
  const factor = monthlyFactor(unit);
  if (factor === HOURS_PER_MONTH) return '1 Hour';
  if (factor === 30) return '1 Day';
  if (factor === 1) return '1 Month';
  return unit;
}

/** Usage type without the region prefix: "EUW3-BoxUsage:t3.micro" → "BoxUsage:t3.micro". */
export function usageCode(usageType: string, region: string): string {
  const prefix = AWS_USAGE_PREFIXES[region];
  return prefix && usageType.startsWith(prefix) ? usageType.slice(prefix.length) : usageType;
}

/** The rows of one resource, from the records kept for its offer. */
export function awsRows(records: AwsRecord[], query: AwsPriceQuery, region: string): PriceRow[] {
  const rows: PriceRow[] = [];
  for (const record of records) {
    if (!matchesAwsQuery(record, query)) continue;
    const tier = Number(record.StartingRange);
    rows.push({
      product: record['Product Family'] || query.offer,
      sku: query.skuColumn ? record[query.skuColumn] ?? '' : '',
      meter: record.PriceDescription ?? '',
      unit: awsUnit(record.Unit ?? ''),
      price: Number(record.PricePerUnit),
      tierMinimumUnits: Number.isFinite(tier) ? tier : 0,
      code: usageCode(record.usageType ?? '', region),
    });
  }
  return sortRows(uniqueRows(rows));
}

/**
 * Downloads one offer file and keeps the records at least one of `queries`
 * can use, reduced to the columns they read.
 */
export async function fetchAwsOffer(
  offer: string,
  region: string,
  queries: AwsPriceQuery[],
  context: SourceContext
): Promise<AwsRecord[]> {
  const maxBytes = maxOfferBytes(context.env);
  const response = await context.fetchImpl(offerUrl(offer, region), {
    cache: 'no-store',
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!response.ok || !response.body) {
    throw new Error(`the AWS Price List answered ${response.status} for ${offer} in ${region}`);
  }
  const length = Number(response.headers.get('content-length'));
  if (Number.isFinite(length) && length > maxBytes) {
    await response.body.cancel().catch(() => undefined);
    throw new TooLargeError(
      `${offer} in ${region} weighs ${Math.round(length / 1048576)} MB, above PRICING_AWS_MAX_OFFER_MB`
    );
  }
  return filterOfferLines(csvLines(response.body, maxBytes), queries);
}

/**
 * The rows of one resource. `offerQueries` lists every query that reads the
 * same offer (only this one by default): the filtered offer file is cached
 * once per offer and region with the records all of them need, so give the
 * same list on every call for a given offer.
 */
export async function loadAwsPrices(
  query: AwsPriceQuery,
  region: string,
  context: SourceContext,
  offerQueries: AwsPriceQuery[] = [query]
): Promise<SourceResult> {
  const fileRegion = query.global ? AWS_GLOBAL_REGION : region;
  const queries = offerQueries.includes(query) ? offerQueries : [...offerQueries, query];
  const offer = await cachedDataset(context, `aws|${query.offer}|${fileRegion}`, () =>
    fetchAwsOffer(query.offer, fileRegion, queries, context)
  );
  return { rows: awsRows(offer.value, query, fileRegion), fetchedAt: offer.fetchedAt };
}
