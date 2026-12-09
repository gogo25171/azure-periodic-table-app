# Adding prices

The [Pricing](../features/pricing.md) card reads the providers' official pricing
APIs. The only hand-written part is the **mapping**: for each resource, which
service, product or plan to look for in the API. This page explains how to add
a mapping for a resource, how to mark a resource as free, and how to add a price
source for a new provider.

Today 169 resources have live prices (Azure 61, AWS 46, Google Cloud 30,
Scaleway 22, OVHcloud 10) and 31 are marked free.

## Where things live

| File | Role |
| --- | --- |
| `src/lib/price-mappings/<provider>.ts` | The mapping table of one provider (`<Id>PriceMapping`: the source query plus the headline's `startingAt`), its region picker and its default region. Client-safe: no network code. |
| `src/lib/price-catalog.ts` | Site-side types (`PriceSheet`, `BaseMeters`, error codes), `PRICE_SOURCES` (API name, currencies, calculator link per provider), `PRICE_QUERIES`, `FREE_RESOURCES` and the headline (`startingAt`). Re-exports the row helpers of `shared.ts`. |
| `src/lib/price-sources/<provider>.ts` | Reader of one API: its query type (`<Id>PriceQuery`), fetch, parse, filter a query into rows. |
| `src/lib/price-sources/shared.ts` | `PriceRow`, units (`monthlyFactor`), `sortRows` / `uniqueRows`, fetch signature, timeout, catalogue cache interface, `NotConfiguredError` / `TooLargeError`. |
| `src/lib/pricing.ts` | The site side: validates the request, picks the source, builds and caches the price sheet. |
| `src/app/api/pricing/[id]/route.ts` | The HTTP route. |
| `src/components/price-section.tsx` | The card. |

## Adding a mapping for a resource

1. **Find the prices in the API.** Look at what the API answers for the
   service, in one region, and write down the exact names to filter on:

    === "Azure"

        ```bash
        curl -sG https://prices.azure.com/api/retail/prices \
          --data-urlencode "\$filter=serviceName eq 'Key Vault' and armRegionName eq 'westeurope'"
        ```

        Filter on `serviceName` (exact), then `productNames`,
        `productNameContains`, `armSkuNames`, and drop noise with
        `excludeProducts` / `excludeMeters`. Set `global: true` for services
        priced in the `Global` region.

    === "AWS"

        ```bash
        curl -s https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/index.json   # offer codes
        curl -s https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/eu-west-3/index.csv | head
        ```

        Name the `offer`, then filter on CSV columns with `where` (exact values,
        e.g. `'Product Family': ['Storage']`), `descriptionIncludes` and
        `excludeDescriptions` (on `PriceDescription`). `skuColumn` picks the
        column shown under the product (instance type, storage class...).
        Global services (Route 53...) set `global: true` to read `aws-other`.

    === "Google Cloud"

        Use the display name of the service (`services: ['Cloud SQL']`), and
        filter SKU descriptions with `descriptionIncludes` /
        `excludeDescriptions`. List both names when Google renamed a service.
        The [SKU explorer](https://cloud.google.com/skus) shows descriptions
        without an API key.

    === "OVHcloud"

        ```bash
        curl -s "https://api.ovh.com/1.0/order/catalog/public/cloud?ovhSubsidiary=FR" | jq '.addons[].planCode'
        ```

        Filter plan codes with `planPrefixes` and `excludePlans`. Storage billed
        per GB sets `per: 'GB'`, so the unit reads `1 GB/Hour`.

    === "Scaleway"

        ```bash
        curl -s "https://api.scaleway.com/product-catalog/v2alpha1/public-catalog/products?page_size=100"
        ```

        Filter on `categories` (`product_category`, exact), then
        `codePrefixes` (SKU path), `productIncludes`, `excludeProducts`.

2. **Add the entry** to `src/lib/price-mappings/<provider>.ts`, keyed by the
   resource id of `src/app/data/<provider>.ts`. Reuse a shared constant when
   several resources bill the same thing (a VM and a scale set).

3. **Decide on the headline.** `startingAt` lists the prices that bill running
   the resource itself; the card shows the cheapest one as "from X / month".
   Use `'all'` when every hourly or monthly row qualifies (VM sizes), or a list
   matched against the meter label or the code, with a trailing `*` for a
   prefix (`'InstanceUsage:*'`, `'/baremetal/em-*'`). Leave it out when the
   cheapest line would mislead: a free tier (the free AKS, Kapsule or MKS
   control plane), an add-on, or a price split in parts (a managed database
   billed as compute plus management plus storage).

4. **Check it against the live API** in the dev server: open the sheet, switch
   regions and currencies, and read the table. Too many rows (the sheet keeps
   300) means the filter is too wide; an empty table in the default region
   means it is too narrow.

5. **Run the checks**: `yarn test` (every mapping key must be a resource id of
   its provider) and `yarn validate:data` (an `orphan-price-mapping` error if
   the id does not exist; the `no-price-mapping` notice disappears).

Only add a mapping when the returned prices really are what the resource bills.
A resource without a mapping still shows its pricing page: that is better than
a wrong price.

## Marking a resource as free

When the provider documents a resource as not billed by itself (resource
groups, virtual networks, subnets, security groups, IAM roles...), add its id to
`FREE_RESOURCES` in `src/lib/price-catalog.ts`. The card then shows a **Free**
notice and the resource counts as covered by the audit. A resource cannot be
both free and mapped (a test checks it).

## Adding a price source for a new provider

`yarn add:provider` already creates `src/lib/price-mappings/<id>.ts` (empty) and
its `PRICE_SOURCES`, `PRICE_QUERIES` and `FREE_RESOURCES` entries, so the new
provider's sheets link to the pricing page. To add live prices:

1. **Pick the official API.** Prefer a public, keyless catalogue. If it needs a
   key, read it from a server-side environment variable (never
   `NEXT_PUBLIC_*`), throw `NotConfiguredError` when it is missing, and send it
   in a header rather than the URL.
2. **Write `src/lib/price-sources/<id>.ts`**, importing only `./shared` (see
   [Price sources are self-contained](#price-sources-are-self-contained)), with:
    - the query type `<Id>PriceQuery`: the filters the API needs for one
      resource, nothing about the card;
    - a `normalize...` function turning the raw answer into a slim list (only
      what the card needs), dropping unsold products and missing or negative
      prices;
    - a `...Rows(data, query, region)` function filtering that list for one
      query and returning `PriceRow`s through `sortRows(uniqueRows(rows))`;
    - a `load...Prices(query, region, [currency,] context)` function returning
      `{ rows, fetchedAt }`. When one download serves every resource, wrap it in
      `cachedDataset(context, '<id>|...', ...)`; use `fetchJson` for JSON (it
      adds the timeout and fails on a non-2xx answer). Read settings from
      `context.env`, never from `process.env`.
3. **Type the mapping** in `src/lib/price-mappings/<id>.ts`:
   `export type <Id>PriceMapping = <Id>PriceQuery & { startingAt?: BaseMeters }`,
   type the table with it, and fill in the region picker.
4. **Register it**: set the real API name and currencies in `PRICE_SOURCES`, and
   add a `case` to `loadRows` in `src/lib/pricing.ts`.
5. **Test it without network**: save a trimmed real answer under
   `tests/fixtures/pricing/`, and cover parsing, filtering, units, currencies,
   errors and caching like the other sources in
   `tests/pricing-providers.test.mjs`, `tests/pricing-sources.test.mjs` and
   `tests/pricing-edge-cases.test.mjs`. The last one also fails if a source
   imports anything outside `src/lib/price-sources/`.
6. **Document it**: a row in the sources table of
   [Pricing](../features/pricing.md), any new variable in `.env.example` and
   [Environment variables](../reference/environment-variables.md).

## Price sources are self-contained

The files of `src/lib/price-sources/` only import each other, with relative
paths: no `@/` alias, no site module (mappings, catalogue, logger, cache), no
Next.js API and no `process.env`. Everything they need comes in as arguments:
the query, the region, the currency and a `SourceContext` (`fetchImpl`, `env`,
a `datasets` cache with a `getOrLoad` method, `ttlMs`, `now`). Pass
`noDatasetCache` to read fresh data on every call.

This is deliberate. The owner decided that prices will move to a separate
**multi-provider price database service**: PostgreSQL, its own container and
versioned API, in its own folder of this repository (for example
`services/pricing/`), with scheduled imports from the official APIs. Those
importers will reuse these sources as they are, and the in-memory cache of
`src/lib/pricing.ts` will become a reader of that database. Until then, keep
the boundary:

- a new helper used by a source goes into `shared.ts` (or the source itself),
  and the site re-exports it if it needs it (`price-catalog.ts` does so for
  `PriceRow`, `sortRows`, `uniqueRows`, `monthlyFactor`);
- card concerns (`startingAt`, region pickers, free resources, the list of
  mapped resources) stay on the site side, in `price-mappings/` and
  `price-catalog.ts`;
- a source that needs every query of a shared download receives them as an
  argument (AWS: `loadAwsPrices(query, region, context, offerQueries)`, the
  site passes `awsOfferQueries(query)`).

`tests/pricing-edge-cases.test.mjs` checks the imports of every source file.

## Keeping mappings fresh

APIs rename services, products and plans. The
[update checklist](maintenance.md) lists what to look at by hand.
