# Admin dashboard

`/admin` runs consistency checks against every provider dataset and lists what
looks wrong: duplicated ids, empty fields, a resource pointing at the wrong
Terraform provider, a description mentioning another cloud, a missing icon file.
It also tells whether the code snippets are up to date with the Terraform
providers, and what the scheduled workflows did.

## Enabling it

```bash
# .env.local
ADMIN_PASSWORD=a-long-random-password
```

Restart the server and open <http://localhost:3000/admin>.

!!! danger "Server side variable"
    `ADMIN_PASSWORD` must **not** be prefixed with `NEXT_PUBLIC_`, otherwise it
    would be shipped in the browser bundle. When the variable is missing,
    `/admin` and `/api/admin/*` answer `404` as if they did not exist — that
    is the default. The variable is read on every request, so setting it on a
    running container only needs a restart, not a rebuild.

The password is posted to `/api/admin/audit`, compared server side in constant
time, and the report is computed there as well. There is no session and no
cookie: closing the page locks it again. Admin requests must be JSON, come
from the site itself and stay under a per-address rate limit (20 per minute),
which slows down password guessing; see
[Admin authentication](access-control.md#admin-authentication).

Below the report, the **API, MCP and features** section turns the MCP server,
the REST API, the chat and usage tracking on or off, sets their access modes
and limits, manages API tokens and shows the call log, without a redeploy:
see [Access, tokens and runtime settings](access-control.md).

## What is checked

| Rule | Severity | Meaning |
| --- | --- | --- |
| `duplicate-id` | error | Two providers use the same id; only the first is reachable at `/resource/<id>`. |
| `missing-field` | error | `id`, `name`, `slug` or `category` is empty. |
| `unknown-category` | error | The category is not declared in the `Categories` enum. |
| `id-format` | error | The id is not lowercase, or contains spaces. |
| `terraform-namespace` | error | `terraformUrl` points at another vendor's Terraform provider. |
| `empty-dataset` | error | The provider has no resource at all. |
| `incomplete-field` | warning | `description`, `length`, `learnUrl`, `terraformUrl` or `restrictions` is empty. |
| `id-prefix` | warning | The id does not start with the provider prefix. |
| `duplicate-slug` | warning | Two resources of the same provider share a naming prefix, unless `SHARED_SLUGS` in `src/lib/data-audit.ts` lists them (one official abbreviation for one ARM type split into several tiles, such as the Windows and Linux scale sets). |
| `length-format` | warning | `length` does not look like `3-24` or `N/A`. |
| `url-scheme` | warning | A URL is not served over https. |
| `foreign-content` | warning | The name or description mentions another cloud provider. |
| `icon-not-found` | warning | The declared icon file does not exist under `public/`. |
| `orphan-price-mapping` | error | A price mapping in `src/lib/price-mappings/` (or a `FREE_RESOURCES` entry) names no resource id: it is never used. |
| `orphan-snippet` | warning | A file of `public/<provider>/code/{terraform,bicep,arm}/` matches no id (or has the wrong extension): the resource was renamed or deleted, and the file is never read. File names are case sensitive on Linux. |
| `superseded-dns-configuration` | warning | An Azure resource carries a `dnsConfiguration` that is ignored, because the Microsoft private endpoint DNS snapshot covers its type: remove the field. |
| `stale-private-endpoint-mapping` | warning | An id of `RELATED_TARGETS` or `GUIDANCE` in `src/lib/private-endpoints.ts` matches no Azure resource: the resource was renamed or deleted. |
| `deprecated-resource` | warning | The provider documentation deprecates the resource (`sync.json`), with the replacement it names. |
| `provider-version-outdated` | warning / notice | The snippets were collected from an older release than the latest on the registry: warning for a major version behind, notice for a minor or patch one. Only with the network (dashboard, `--online`). |
| `snippet-not-collected` | notice | The last collection could not refresh the snippet (no documentation page or no example at that release). |
| `missing-icon` | notice | No icon declared: the cell uses the default icon. |
| `missing-terraform-code` | notice | No Terraform snippet. |
| `missing-pricing`, `missing-portal` | notice | No pricing or console URL. |
| `no-price-mapping` | notice | No price mapping and not marked free: the price card only links to the pricing page (see [Adding prices](../contributing/adding-prices.md)). |
| `slug-format` | notice | The naming prefix does not end with a hyphen. |

## Synchronisation

The first section of the dashboard reads the `sync.json` file the collector
writes for each provider (see [Provider versions and changelogs](provider-versions.md)):

| Column | Meaning |
| --- | --- |
| Collected | Terraform release the snippets were read from, linked to the docs commit. |
| Latest | Latest release on the Terraform registry (cached one hour) and how long ago it was published. |
| Status | *up to date*, *patch / minor / major version behind*, *unknown* (registry unreachable) or *never collected* (no `sync.json`). |
| Last recorded run | Date of the last collection that changed something: runs that change nothing are not recorded. |
| Snippets, Without snippet, Orphans | Terraform snippet coverage of the dataset. |
| Not refreshed, Hand-written, Deprecated | Resources the last run could not refresh, snippets listed in `python/manual-snippets.json`, resources deprecated by the provider docs (hover for the ids). |

Below the table, the recorded runs of each provider list the resources they
added, modified, removed or could not refresh.

## Scheduled tasks

Each cron workflow (`run-code-collector.yml` on Sundays at 00:00 UTC,
`detect-new-resources.yml` on Mondays at 05:00 UTC, `dependency-check.yml` on
Mondays at 06:00 UTC) is listed with its schedule and
next run. With a GitHub token on the server, the latest runs (status and link)
and the pull requests opened by the snippet workflow are listed too:

```bash
# .env.local, server side
GITHUB_TOKEN=github_pat_...        # read-only: Actions and Pull requests
GITHUB_REPOSITORY=owner/repo       # optional, defaults to NEXT_PUBLIC_GITHUB_URL
```

Without a token, only the schedule and what `sync.json` records are shown.

## The same checks in a terminal

The rules live in `src/lib/data-audit.ts` and are shared with the CLI, so the
dashboard and CI never disagree:

```bash
yarn validate:data              # errors fail the command
yarn validate:data --strict     # warnings fail it too
yarn validate:data --verbose    # also print the notices
yarn validate:data --provider aws
yarn validate:data --json
yarn validate:data --online     # also compare the collected releases to the registry
```

`yarn validate:data` runs on every push through the
[CI workflow](../contributing/tooling.md).
