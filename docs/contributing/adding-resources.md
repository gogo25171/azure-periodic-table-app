# Adding new resources

A resource is one entry of the `columns` array of a provider dataset
(`src/app/data/<provider>.ts`). The array **is** the layout: one entry per
vertical column of the table, in render order.

## The scripted way

```bash
yarn add:resource
```

The script asks for every field, suggests an id from the display name, lists the
available categories, inserts the entry in the column of your choice (or in a
new column) and finally runs the data checks on the result.

Non interactive mode, useful for bulk imports:

```bash
yarn add:resource --file resource.json
cat resource.json | yarn add:resource --file -
```

```json
{
  "provider": "scaleway",
  "id": "scaleway-cockpit",
  "name": "Cockpit",
  "slug": "obs-",
  "description": "Observability stack based on Grafana, Prometheus and Loki.",
  "length": "N/A",
  "category": "MANAGEMENT",
  "learnUrl": "https://www.scaleway.com/en/docs/cockpit/",
  "terraformUrl": "https://registry.terraform.io/providers/scaleway/scaleway/latest/docs/resources/cockpit",
  "restrictions": "One Cockpit per project.",
  "resource": "scaleway_cockpit",
  "entity": "cockpits",
  "scope": "project",
  "icon": "",
  "terraformCode": "resource \"scaleway_cockpit\" \"main\" {\n  plan = \"free\"\n}",
  "pricingReferenceUrl": "https://www.scaleway.com/en/pricing/",
  "portalUrl": "https://console.scaleway.com/cockpit/overview",
  "column": "new"
}
```

`category` accepts the enum key (`MANAGEMENT`) or its label (`Management`).
`column` accepts a 1 based index or `"new"`; without it the resource goes to the
last column. The file may also hold an **array** of payloads, inserted in order.

## Finding the missing resources

```bash
yarn detect:resources                                   # summary for every provider
yarn detect:resources --provider aws --out detected.json
```

The script reads the provider's documentation index from the Terraform registry
(`https://registry.terraform.io/v1/providers/<namespace>`), removes the
resources the dataset already covers (the resource type parsed from
`terraformUrl`, or the first `resource` block of the snippet when the URL points
elsewhere), and prints, per provider:

- **missing**: registry resources with no cell;
- **top-level**: the missing ones that do not extend another resource
  (`aws_s3_bucket_policy` extends `aws_s3_bucket`, so it is not top-level);
- **new**: the missing ones absent from the release that was current
  `--since-days` days ago (7 by default, or `--since-version <x.y.z>`);
- **stale**: cells whose resource no longer exists in the registry.

| Option | Description |
| --- | --- |
| `--provider aws,ovh` | Restrict to some providers. |
| `--out <file>` | Write the payload array (`-` for stdout). |
| `--scope <scope>` | Which missing resources go to `--out`: `top-level` (default), `new` or `all`. |
| `--since-days <n>`, `--since-version <x.y.z>` | Reference release for **new**. |
| `--report-dir <dir>` | Issue bodies, `<provider>.new.json` and `summary.json` (used by CI). |
| `--json`, `--verbose` | Full result as JSON; list every top-level candidate. |

Each payload is pre-filled with what the registry knows: `id` (provider prefix +
resource slug), `name`, `terraformUrl`, `resource` (the Terraform type, except
for Azure where it holds the ARM namespace) and a suggested `category`. The
category comes from the categories the dataset already uses for the same registry
subcategory, then from keywords. The naming fields (`slug`, `length`,
`restrictions`), the `description` and the `learnUrl` are left empty: Terraform
does not expose them. An extra `_detection` object (subcategory, parent
resource, link to the doc source) helps the triage and is ignored by
`yarn add:resource`.

The output is a starting point, never something to insert as is: delete the
sub-resources, fill the empty fields, check the category, then run
`yarn add:resource --file detected.json`. An empty `slug` fails
`yarn validate:data`, on purpose.

`detected*.json` files at the repository root are git-ignored.

Every Monday the `detect-new-resources.yml` workflow runs the same diff with
`--report-dir` and opens, or updates, one issue per provider labelled
`new-resources` (an issue is only opened when something is new; an open one is
always refreshed). It needs no secret beyond the default `GITHUB_TOKEN`, keeps
the payloads as a workflow artifact for 30 days, and never commits: a
misclassified resource costs more than a missing one.

## The `Item` fields

### Required

| Field | Description |
| --- | --- |
| `id` | Unique across **every** provider; it is the URL of the resource sheet. Prefix it with the provider prefix (`aws-`, `gcp-`, `ovh-`, `scaleway-`). |
| `name` | Name displayed in the cell and in the sheet. |
| `slug` | Naming prefix of the convention, e.g. `s3-`. Ends with a hyphen. |
| `description` | One or two sentences describing the service. |
| `length` | Allowed name length, e.g. `3-63` or `N/A`. |
| `category` | A value of the `Categories` enum. |
| `learnUrl` | Official documentation. |
| `terraformUrl` | Terraform registry page **of the right provider**. |
| `restrictions` | Allowed characters and constraints. |
| `icon` | Path under `public/`, or `''` to use the default icon. |
| `terraformCode` | Snippet displayed in the Code tab. |

### Optional

| Field | Description |
| --- | --- |
| `resource`, `entity` | Namespace and entity, displayed as `resource/entity`. |
| `scope` | `project`, `region`, `global`, `tenant`... |
| `bicepCode`, `armCode` | Azure only; the extra tabs are hidden elsewhere. |
| `pricingReferenceUrl` | Pricing page, also shown by the price card when there is no live price. |
| `portalUrl` | Console or manager page. |
| `lifecycle` | Retirement, preview or legacy notice, shown under the title. A value that starts with `Retired` or `Discontinued` turns it red, adds a warning above the snippets and removes the Private Endpoints card (as does `Legacy cluster type`). |
| `namingSource`, `namingKey` | Where the naming prefix comes from (the Azure Verified Modules naming utility and its key, the Cloud Adoption Framework, or `Directory abbreviation` when the catalog chose it), shown in the Naming card with a link to the source. |
| `dnsConfiguration` | Azure private endpoints (sub-resources and DNS zones), **only** for a resource type that Microsoft's [private endpoint DNS page](https://learn.microsoft.com/en-us/azure/private-link/private-endpoint-dns) does not list. Everything else comes from the snapshot of that page, see [Private endpoints](../features/providers.md#azure-private-endpoints); `yarn validate:data` warns when the field is redundant. |

!!! warning "Snippets can be overridden"
    If `public/<provider>/code/terraform/<id>.tf` exists, its content replaces
    `terraformCode` at request time. For Azure, edit the file rather than the
    dataset.

## Checking your addition

```bash
yarn validate:data --provider scaleway
yarn dev     # then pick the provider and click the cell
```

To show live list prices in the sheet, add a price mapping for the new id (or
mark it free): see [Adding prices](adding-prices.md). Without one, the audit
lists the resource as a `no-price-mapping` notice.

`yarn validate:data` catches duplicated ids, an id missing its prefix, a
`terraformUrl` pointing at another vendor, a missing icon file and the empty
fields. The [admin dashboard](../features/admin.md) shows the same report in the
browser.
