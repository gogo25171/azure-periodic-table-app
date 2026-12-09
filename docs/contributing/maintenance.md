# Update checklist

Most of the data upkeep is automated: the weekly collector refreshes the code
snippets, `yarn validate:data` catches broken data, and the dependency workflow
reports outdated packages. This page lists what is **still manual**, in the
order to go through it when updating the project.

!!! tip "For coding agents"
    When asked to *update* the project, walk this page top to bottom, report
    what each step found, and commit fixes step by step with `yarn verify`
    green. Add a step here whenever something new turns out to need a human.

## 1. Data health

```bash
yarn validate:data --verbose --online
```

Triage every warning: `orphan-snippet` (a resource was renamed or deleted),
`deprecated-resource` (see step 5), `provider-version-outdated` (the weekly
collection did not run or its pull request is not merged),
`incomplete-field`, `icon-not-found`, `foreign-content`... The rules and their
meaning are listed on the [admin dashboard](../features/admin.md) page.

## 2. The weekly snippet pull request

`run-code-collector.yml` opens a pull request on the
`automated-code-snippet-update` branch every Sunday when the collection changed
something. Read its diff before merging:

- `public/<provider>/code/sync.json` sums the run up: release collected, and
  in `history[0]` the resources added, modified, removed or not refreshed. The
  same list is on `/admin` (*Synchronisation*).
- The collector keeps the first documentation example that declares the
  resource, which is not always the best one (a page shared by several
  resources, such as `azurerm_cognitive_account`, documents a single `kind`).
  When a snippet gets worse, restore it, improve it by hand and add its id to
  `python/manual-snippets.json` with the reason: the collector then never
  overwrites it.
- Resources in `failed` (`not-found`: the page is gone at that release, often a
  retired resource; `no-example`) keep their previous snippet: decide whether
  to pin their `terraformUrl` to the last release that had them, replace or
  delete them.
- Review the hand-written list itself from time to time: a snippet listed
  there no longer follows the provider docs.

The same run refreshes `src/app/data/private-endpoint-dns.json` from
Microsoft's [private endpoint DNS page](https://learn.microsoft.com/en-us/azure/private-link/private-endpoint-dns).
In the pull request, check that a removed zone or group is really gone from the
page. When the run is red on the *Report a failed private endpoint DNS refresh*
step, the script refused the page (a group ID disappeared, or a table changed
shape): read the error, compare the page with the snapshot, and fix
`python/refresh-private-endpoint-dns.py` or update the snapshot by hand. A new
ARM type on the page appears in the snapshot by itself; if the catalog has no
resource for it, consider adding one (step 4).

## 3. Provider releases and pinned versions

Open `/admin` (*Synchronisation* and *Scheduled tasks*), or run
`yarn validate:data --online`, and check for each provider:

- **Status** *behind*: the latest registry release is newer than the one the
  snippets were read from. Either the weekly run has not happened yet, its
  pull request is waiting (merge it), or it failed (*Scheduled tasks* lists the
  run with a `GITHUB_TOKEN`; otherwise open the Actions tab). Start a run by
  hand with *Run workflow* on `run-code-collector.yml`, or locally with
  `cd python && python3 terraform-collector.py <provider>`. A **major**
  release deserves a closer look at the pull request: breaking changes rename
  arguments and remove resources, so expect `not-found` / `no-example`
  entries.
- **Never collected** or no release recorded: the collector read the default
  branch (the repository does not tag `v<version>`) or never ran. A run that
  cannot reach the registry, or cannot resolve the tag of a provider that had a
  release recorded, is **skipped** and keeps the previous files: look at the
  workflow log (`skipped, ...`) when the date of the last recorded run does
  not move for weeks.
- **Pinned documentation links**: a `terraformUrl` with a release instead of
  `/latest/` is read at that release on purpose (the resource was removed from
  the provider, e.g. `data-lake-store` at `2.99.0`). Bump the pinned release,
  or go back to `/latest/`, only when the resource exists at a newer release:
  open the registry page at `/latest/`, and if it answers, switch the link,
  run the collector for the provider and review the snippet. Leave the pin
  otherwise, and consider retiring the resource (step 5). The current pins:

  ```bash
  grep -n "registry.terraform.io/providers/[^/]*/[^/]*/[0-9]" src/app/data/*.ts
  ```

- **History**: the recorded runs (`history` of `sync.json`, the last 20 runs
  that changed something) should match the merged pull requests. A resource
  that shows up in `modified` week after week usually means the documentation
  example changes often or the collector picks a different block each time:
  pin it in `python/manual-snippets.json` if the churn is noise.
- **Schema**: after an incompatible change of `sync.json`, bump
  `SYNC_SCHEMA` in both `python/collector_common.py` and
  `src/lib/provider-sync.ts` (a test fails when they differ) and rerun the
  collector for every provider.

## 4. New services

The datasets only grow by hand. For each provider, compare its catalogue with
the table and add what is missing with `yarn add:resource`:

- **Terraform registry**: the weekly *Detect new resources* workflow opens or
  updates one issue per provider (label `new-resources`) listing the resources
  added to the registry since the previous week, the backlog of top-level
  resources missing from the table, and the cells whose resource left the
  registry. Triage it, then run
  `yarn detect:resources --provider <id> --scope new --out detected.json`,
  curate the payloads and insert them
  ([details](adding-resources.md#finding-the-missing-resources)). Namespaces:
  `hashicorp/azurerm`, `hashicorp/aws`, `hashicorp/google`, `ovh/ovh`,
  `scaleway/scaleway`.
- **Renamed or rebranded products**: Azure in particular renames services
  (Azure AI Foundry absorbing Azure OpenAI and AI Studio, Microsoft Fabric,
  Microsoft Entra...). Update the name and description, keep the id so
  existing links keep working.
- **Naming conventions** (`slug`, `length`, `restrictions`) are never exposed
  by Terraform: take them from the provider documentation (for Azure, the
  *Naming rules and restrictions* page and the CAF abbreviations).
- **Snippets of the new resources**: the weekly workflow only runs
  `terraform-collector.py`. For a new Azure resource, also run
  `bicep-collector.py` and `arm-collector.py` (from `python/`), keep only the
  files of the new ids, and read every generated Terraform file: the collector
  replaces every `name = "..."` line, including the ones of data sources.

## 5. Retired services

- Cells whose resource left the registry: the *stale* section of the weekly
  issue, or `yarn detect:resources` (lines starting with `!`).
- When Microsoft retires an Azure service, set its `lifecycle` to a sentence
  that starts with `Retired` (or `Discontinued`) and names the replacement: the
  sheet shows it in red, warns above the snippets and drops the Private
  Endpoints card. Keep the resource and its snippets for existing deployments.
- Resources whose `terraformUrl` is pinned to an old provider release instead
  of `/latest/`: the resource sheet flags them, and they usually mean the
  resource was removed from the provider. Decide whether to keep, replace or
  delete the resource.
- `deprecated-resource` warnings: the collector reads the deprecation notices
  of the provider docs (and the replacement they name) into `sync.json`; the
  resource sheet shows a *Deprecated* badge. Notices phrased unusually are
  missed, so still look at the docs of the resources you touch.

```bash
grep -n "registry.terraform.io/providers/[^/]*/[^/]*/[0-9]" src/app/data/*.ts
```

## 6. API versions of the Azure snippets

The Bicep and ARM tabs show the API version of each snippet. Look for:

- **preview** API versions that now have a stable release;
- API versions that are several years old.

```bash
grep -l "preview" public/azure/code/bicep/*
```

The snippets are regenerated by `python/bicep-collector.py` and
`python/arm-collector.py`, so fix the source (the `resource` / `entity` fields
of `azure.ts`) rather than the generated file.

## 7. Icons

- Prefer theSVG for new AWS and Google Cloud artwork and map the selected
  slugs in `scripts/icon-map.json`. Run `yarn icons:sync` to fill missing files.
- To review upstream changes, run `yarn icons:sync --update --dry-run`.
  Apply with `yarn icons:sync --update`, inspect the changed SVGs and commit
  them with their source revision. See [Provider icons](../features/providers.md).
- OVHcloud and Scaleway have no icon pack yet: look again for an open source
  one.
- Run `yarn validate:data` to catch broken paths.

## 8. Price mappings

The [Pricing](../features/pricing.md) card reads the official APIs live, but
the mappings in `src/lib/price-mappings/` are written by hand and go stale when
a provider renames a service, a product or a plan. Nothing fails loudly: the
sheet just shows an empty table or a different "from" amount.

- Start the app, open a few sheets per provider (a VM, a database, a storage
  account, a load balancer) and check that the table is filled in the default
  region and that the "from" amount is plausible against the provider's
  pricing page.
- **Azure**: the API keeps old service names (AI Search is still `Azure Cognitive Search`) but sometimes moves products: an
  empty table means the `serviceName` or `productName` changed.
- **AWS**: compare the offer codes with
  `https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/index.json`, and the
  instance types of `COMMON_EC2_SIZES` / `RDS_SIZES` with the current
  generations. Check that the `AmazonEC2` file still fits under
  `PRICING_AWS_MAX_OFFER_MB` (`curl -sI .../AmazonEC2/current/us-east-1/index.csv`).
- **Google Cloud** (with a key): service display names and SKU descriptions
  (new machine families for `computeEngine`).
- **OVHcloud**: new instance ranges and plan names (`databases.*` plans were
  renamed from essential/business to discovery/production), new location
  suffixes besides `.3AZ`.
- **Scaleway**: `v2alpha1` of the catalog API may move to a stable version;
  new product categories and instance ranges.
- `yarn validate:data --verbose` lists the resources without a mapping
  (`no-price-mapping`): map the most used ones, see
  [Adding prices](adding-prices.md).

## 9. Dependencies

```bash
yarn check:deps
```

Upgrade by steps (see the dependency notes in `TODO.md`), never with
`npm install`.

## 10. API access and tokens

On a running deployment with `ADMIN_PASSWORD`, open `/admin`, section
*API, MCP and features*:

- fix the configuration warnings it lists (no `DATA_DIR`, token mode without a
  token, missing `CLIENT_IP_HEADER` behind a proxy, short password...);
- revoke the tokens nobody uses any more (*Last used* resets on restart, so
  check over a few days) and the `API_TOKENS` entries of departed clients;
- read the counters: many `429` means a limit too low or a client to contact,
  many `401` a client with a revoked token.

## 11. Documentation

- Resource counts per provider in `docs/index.md` and
  `docs/features/providers.md`.
- Screenshots in the documentation when the layout changed.
- `yarn update:credits` (CI fails when the credits page is stale).
