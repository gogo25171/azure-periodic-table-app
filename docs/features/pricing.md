# Pricing

The resource sheet has a **Pricing** card with the public list prices of the
resource: a "from X / month" headline when it makes sense, then a table of
prices by product, SKU, meter and billing unit, for the region and currency you
pick. The prices come **directly from each provider's official pricing API**,
read by the server and cached, never from a copy kept in the repository.

## What the card shows

| State | When | What you see |
| --- | --- | --- |
| Live prices | The resource has a price mapping and the API answered. | Region and currency pickers, the price table, the source and the time the prices were read, links to the pricing page and the calculator. |
| Estimate | The "from" amount comes from an hourly or daily price. | An **Estimate** badge: hourly price × 730 hours (daily × 30), before usage-based charges such as storage, traffic or requests. A price already billed per month has no badge. |
| No "from" amount | The cheapest line would mislead (a free tier, an add-on, a price split between compute and storage...). | The table only. |
| Free | The provider does not bill the resource itself (resource group, VPC, subnet, IAM role...). | A **Free** notice: you pay for what runs in it or goes through it. |
| No mapping | Nobody mapped the resource to the pricing API yet. | A short notice with the pricing page and the calculator. |
| Not enabled | The source needs a key the server does not have (Google Cloud), or the AWS file is above the configured size. | "Live prices for this resource are not enabled on this site", with the links. |
| Unavailable | The API could not be read (offline, timeout, error). | "The live prices are unavailable right now", with the links. The sheet itself keeps working. |

Every price is a **public list price, excluding discounts, commitments and
taxes**: pay-as-you-go only, no reservations, savings plans or Spot capacity.

## Sources

| Provider | Official API | Key | Currencies | Regions in the picker |
| --- | --- | --- | --- | --- |
| Azure | [Retail Prices API](https://learn.microsoft.com/rest/api/cost-management/retail-prices/azure-retail-prices) | none | USD, EUR, GBP, CHF, CAD, AUD, JPY | 17 Azure regions |
| OVHcloud | Public order catalog (`/1.0/order/catalog/public/cloud`) | none | EUR (FR subsidiary), GBP (GB subsidiary) | 1-AZ and 3-AZ regions |
| AWS | [Price List Bulk API](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/using-ppslong.html) (CSV offer files) | none | USD only | 14 AWS regions |
| Google Cloud | [Cloud Billing Catalog API](https://cloud.google.com/billing/docs/how-to/get-pricing-information-api) | **API key** | USD, EUR, GBP, CHF, CAD, AUD, JPY | 14 Google Cloud regions |
| Scaleway | Product catalog API (`/product-catalog/v2alpha1/public-catalog/products`) | none | EUR only | Paris, Amsterdam, Warsaw |

How each one is read:

- **Azure**: one filtered OData query per resource (service, product, SKU,
  region, `priceType eq 'Consumption'`), up to three pages of 1,000 rows.
- **OVHcloud** and **Scaleway**: the whole catalogue (a few MB) is read once and
  serves every resource of the provider.
- **AWS**: one CSV offer file per service and region. Most weigh a few kB to a
  few MB, but `AmazonEC2` (instances, EBS volumes, NAT gateways) weighs 170 to
  300 MB per region. The file is streamed line by line and only the on-demand
  rows a mapping needs stay in memory; streaming the Paris file takes about ten
  seconds the first time. `PRICING_AWS_MAX_OFFER_MB` caps the download.
- **Google Cloud**: the service list and the SKUs of each service are read with
  the key, sent in the `X-Goog-Api-Key` header (never in a URL).

## Turning on Google Cloud prices

1. In a Google Cloud project, enable the **Cloud Billing API**.
2. Create an **API key** (*APIs & Services → Credentials*) and restrict it to
   the Cloud Billing API. The Catalog API is free.
3. Set it on the server: `GOOGLE_CLOUD_PRICING_API_KEY=...` in `.env` (Docker)
   or in the project settings (Vercel). It is a server-side variable: never
   prefix it with `NEXT_PUBLIC_`.

Without it, the Google Cloud sheets say live prices are not enabled.

## Cache

Each server process keeps two caches in memory, both with the lifetime set by
`PRICING_CACHE_TTL_SECONDS` (one day by default):

- the **catalogues** (OVHcloud and Scaleway catalogues, AWS offer files reduced
  to the useful rows, Google service and SKU lists), at most 100 entries;
- the finished **price sheets**, per resource, region and currency, at most 500.

Concurrent requests for the same entry share one upstream call, failures are
never cached, and the route lets browsers and CDNs keep a sheet for an hour.
A restart empties the caches, and each instance of a scaled-out deployment
keeps its own: fine for public catalogue data.

!!! note "Next step: a price database"
    The prices will move to a separate multi-provider price database service
    (PostgreSQL, its own container and API), filled by scheduled imports from
    the same official APIs. The price card and this route will then read that
    database instead of calling the APIs, and the in-memory cache becomes a
    reader of it. The price sources are already written to be reused by those
    importers: see [Adding prices](../contributing/adding-prices.md#price-sources-are-self-contained).

## The API route

```text
GET /api/pricing/<resource id>?region=<region>&currency=<currency>
```

| Status | Body | Meaning |
| --- | --- | --- |
| 200 | price sheet | `rows`, `totalRows`, `startingAt` (with `estimated`), `fetchedAt`, `source`, `calculatorUrl`. |
| 400 | `{"error":"bad-region"}` / `{"error":"bad-currency"}` | Not offered by this provider's source. |
| 404 | `{"error":"no-mapping"}` | No price mapping (free resources included). |
| 404 | `{"error":"not-configured"}` | Google Cloud without `GOOGLE_CLOUD_PRICING_API_KEY`. |
| 404 | `{"error":"disabled"}` | `PRICING_ENABLED=false`. |
| 502 | `{"error":"too-large"}` | AWS offer file above `PRICING_AWS_MAX_OFFER_MB`. |
| 502 | `{"error":"upstream-error"}` | The pricing API could not be read. |

Only known regions and currencies are accepted, so a visitor cannot grow the
caches or change the upstream query.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PRICING_ENABLED` | `true` | `false` turns live prices off: the card disappears from mapped resources and the route answers `disabled`. |
| `PRICING_CACHE_TTL_SECONDS` | `86400` | Lifetime of both caches; `0` disables them. |
| `PRICING_AWS_MAX_OFFER_MB` | `400` | Largest AWS offer file downloaded. `64` leaves `AmazonEC2` out. |
| `GOOGLE_CLOUD_PRICING_API_KEY` | *(empty)* | Turns on Google Cloud prices. |

See [Environment variables](../reference/environment-variables.md).

## Pricing a whole Terraform plan

The card prices one resource. To estimate a complete Terraform plan, use a
dedicated tool:

- [Infracost](https://www.infracost.io/): open source CLI, but its pricing API
  is a hosted service that needs a key;
- [Terracost](https://github.com/cycloidio/terracost): open source, prices
  computed from the providers' own catalogues;
- any other free and open source estimator that reads `terraform show -json`.

## Coverage

Which resources have prices is decided by hand in `src/lib/price-mappings/`:
`yarn validate:data --verbose` lists the resources without a mapping
(`no-price-mapping` notices), and
[Adding prices](../contributing/adding-prices.md) explains how to add one.
