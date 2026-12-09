# AGENTS.md

Guidance for AI coding agents (Claude Code, Codex, GitHub Copilot, Cursor...) working in this repository. It is the single source: `CLAUDE.md` only imports it, so edit the guidance here.

## Commands

The root launchers `project.ps1` and `project.sh` use Docker Compose. Use `dev` for live reload (no bind mounts: `docker/compose.dev.yml` uses `docker compose watch` to copy `src/` and `public/` into the container, see docs/deployment/docker.md), `prod` for a checked production build and startup, `check` for verification, and `stop` to stop the app. Run either launcher with `help` for all actions.

```bash
yarn install          # required first; yarn only (package-lock.json is git-ignored)
yarn dev              # dev server at http://localhost:3000
yarn build            # next build
yarn start            # serve the production build
yarn lint             # eslint . (`next lint` is deprecated in Next 15.5)
yarn typecheck        # tsc --noEmit
yarn test             # node --test through scripts/run-tests.mjs (no test framework installed)
yarn validate:data    # provider dataset checks (src/lib/data-audit.ts)
yarn verify           # lint + typecheck + test + validate:data — what CI runs
yarn gh:check         # yarn verify, then the GitHub Actions status of the branch (needs gh)
yarn check:deps       # yarn outdated + yarn audit summary
yarn add:resource     # guided (or --file resource.json) insertion of a resource
yarn detect:resources # Terraform registry vs. datasets: missing, new and stale resources (--out payloads.json)
yarn add:provider     # scaffolds a provider across the 12 files that must know about it
yarn update:credits   # regenerates docs/about/credits.md from git shortlog (CI checks it)
yarn icons:sync       # fills missing AWS/GCP icons from the pinned theSVG commit in scripts/icon-map.json
yarn hooks:install    # git config core.hooksPath .githooks (pre-commit runs yarn verify)
```

Docs site (MkDocs, separate from the app):

```bash
pip install -r docs/requirements.txt
mkdocs serve          # http://localhost:8000
mkdocs build --strict # what CI runs
```

Data collectors (run from the `python/` directory, which is where their relative paths resolve):

```bash
cd python && pip install -r requirements.txt && python3 terraform-collector.py [provider...]
python -m unittest discover -s tests   # offline collector tests (python/tests), also run by the weekly workflow
```

Tests live in `tests/` and run on the built-in Node.js runner through `scripts/run-tests.mjs` (which lists the files itself: globs need Node 22, and a bare directory fails on Windows), loading the TypeScript sources with `scripts/lib/load-ts.mjs` — there is no Jest/Vitest dependency, so add new tests as `tests/*.test.mjs`. CI (`.github/workflows/ci.yml`) runs lint, typecheck, tests, `validate:data`, the build and the credits check on every push.

npm is not used at all: there is no `package-lock.json` (git-ignored) and `yarn check:deps` reads `yarn outdated` / `yarn audit`.

## Architecture

Next.js 15 App Router + React 19 + Tailwind + shadcn/ui (`src/components/ui/`, configured via `components.json`). Path alias `@/*` → `./src/*`.

### The page is rendered by the layout, not by `page.tsx`

`src/app/page.tsx` is an empty fragment. The entire table UI lives in [layout.tsx](src/app/layout.tsx), which wraps `{children}` in `ThemeProvider` → `LanguageProvider` → `CloudProviderProvider` → [table-wrapper.tsx](src/components/table-wrapper.tsx). `TableWrapper` is the real client-side root: it owns search text, active category, full-screen state, and renders `Header`, `Topbar` and the current view *around* its children: `PeriodicTable` or [Mindmap](src/components/mindmap.tsx), picked by the toolbar view selector (`VIEW_MODES` in [src/lib/views.ts](src/lib/views.ts), persisted in `localStorage`, see docs/features/views.md).

The consequence is that `/resource/[id]` renders the sidebar as `children` **on top of** the still-mounted table — clicking a cell is a shallow navigation, not a page swap. [ConditionalLink](src/lib/ConditionalLink.tsx) wraps each cell.

Standalone routes opt out: `TableWrapper` checks `usePathname()` with `isStandalonePath` ([src/lib/routes.ts](src/lib/routes.ts)) and renders only `children` for `/admin` and `/resource/[id]/details`, the detailed, printable resource page (pre-generated with `generateStaticParams`, print CSS in `globals.css`; see [docs/features/resource-pages.md](docs/features/resource-pages.md)).

### Multi-provider data model

Providers are `'azure' | 'aws' | 'google' | 'ovh' | 'scaleway'`, held in [CloudProviderContext.tsx](src/contexts/CloudProviderContext.tsx) (in-memory only, defaults to `azure`, not persisted).

Each provider has one data module in [src/app/data/](src/app/data/) that exports the same three things: `Item`, `ColumnType`, and `columns: ColumnType[]`. The `Item`/`ColumnType` types are **duplicated verbatim in every provider file** rather than shared; the rest of the app imports the types from `@/app/data/azure` and treats them as the canonical shape. Keep new provider files structurally identical or the components will not type-check.

`columns` is the visual layout: each entry is one vertical column of the table, in render order.

`/resource/[id]` resolves the id across **all** datasets in order ([src/lib/resource-catalog.ts](src/lib/resource-catalog.ts), server-only), so ids must be globally unique. Non-Azure ids carry a provider prefix (`aws-`, `gcp-`, `ovh-`, `scaleway-`); Azure keeps bare ids for backwards compatibility. `yarn validate:data` enforces this.

Adding a provider touches twelve places — run `yarn add:provider` rather than doing it by hand; the list is in [docs/contributing/adding-providers.md](docs/contributing/adding-providers.md) and encoded in [scripts/add-provider.mjs](scripts/add-provider.mjs).

### Data quality checks

[src/lib/data-audit.ts](src/lib/data-audit.ts) holds every dataset rule (duplicate ids, missing fields, wrong Terraform namespace, foreign provider keywords, icon files, URL scheme...). It is consumed by two front-ends:

- [/api/admin/audit](src/app/api/admin/audit/route.ts) → the `/admin` dashboard, gated by the server-side `ADMIN_PASSWORD` (empty means disabled, the route answers 404) through [admin-auth.ts](src/server/admin-auth.ts).
- [scripts/validate-data.mjs](scripts/validate-data.mjs) → the CLI and CI, which loads the TypeScript through [scripts/lib/load-ts.mjs](scripts/lib/load-ts.mjs) (a `ts.transpileModule` + require shim, no build step).

Severity contract: `error` means the app misbehaves (CI fails), `warning` means a data gap, `info` is cosmetic.

### Internationalisation

[src/i18n/dictionaries.ts](src/i18n/dictionaries.ts) holds the `en` (reference) and `fr` dictionaries; `Dictionary` is typed from `en`, so a missing French key fails the build. [LanguageContext.tsx](src/i18n/LanguageContext.tsx) exposes `useLanguage()` / `useTranslation()`; the choice is persisted in `localStorage` (`periodic-table.language`) and the first render uses `NEXT_PUBLIC_DEFAULT_LANGUAGE`.

Category labels are translated through the computed `category.${Categories.X}` keys.

### Code snippets: filesystem overrides the data file

`Item` carries inline `terraformCode` / `bicepCode` / `armCode`, but `readCodeSnippets` in [src/lib/resource-code.ts](src/lib/resource-code.ts) overwrites them by reading `public/<provider>/code/{terraform,bicep,arm}/<id>.{tf,bicep,json}` when those files exist. It is called by the side panel route [resource/[id]/page.tsx](src/app/resource/[id]/page.tsx) at request time and by the detailed page [resource/[id]/details/page.tsx](src/app/resource/[id]/details/page.tsx) at build time (a new snippet file reaches the detailed pages with the next build). All five providers have Terraform files. Azure also has Bicep and ARM files. So to change an Azure snippet, edit the file under `public/azure/code/`, not the string in `azure.ts`, and for a Terraform one also list its id in `python/manual-snippets.json`, or the weekly collector overwrites it.

That directory is machine-generated by [python/terraform-collector.py](python/terraform-collector.py), which regex-scrapes `id`/`slug`/`terraformUrl` out of the `.ts` data files and pulls the first example declaring the resource from the provider's docs on GitHub, read at the Git tag of the latest registry release (a pinned `terraformUrl` at its own release; per-provider namespace and docs path; hashicorp uses `website/docs/r/*.html.markdown`, ovh/scaleway use `docs/resources/*.md`). Snippets listed in `python/manual-snippets.json` are hand-written and never overwritten. A weekly workflow (`run-code-collector.yml`) runs it and opens a PR on the `automated-code-snippet-update` branch. `arm-collector.py` and `bicep-collector.py` are Azure-only and read `../src/app/data/azure.ts`.

### Provider versions: `sync.json` and `changelog.json`

The Terraform collector also writes `public/<provider>/code/sync.json` (release and docs commit collected, per resource status: changed in, pinned, not refreshed, hand-written, deprecation notice; history of the runs that changed something, a run that changes nothing is not written; a provider whose registry release or recorded tag cannot be resolved is skipped and keeps its files, so no wrong release is ever recorded) and `changelog.json` (per resource history parsed from the provider CHANGELOG files by `python/changelog_parser.py`). The TypeScript side is [src/lib/provider-sync.ts](src/lib/provider-sync.ts) (types, `SYNC_SCHEMA`, pure helpers: bump the schema in both languages together) and [provider-sync-files.ts](src/lib/provider-sync-files.ts) (server reads). They feed the *Compatibility* box of the Terraform tab ([resource-compatibility.tsx](src/components/resource-compatibility.tsx)), three audit rules (`provider-version-outdated` needs the registry, so only `/admin` and `yarn validate:data --online` run it), and the *Synchronisation* / *Scheduled tasks* sections of `/admin`, assembled with injected I/O in [admin-sync.ts](src/lib/admin-sync.ts). The cron workflows shown there are declared in `SCHEDULED_WORKFLOWS` ([scheduled-tasks.ts](src/lib/scheduled-tasks.ts)); a test fails when a workflow `schedule:` is not listed. Runs and pull requests come from the GitHub API only when `GITHUB_TOKEN` is set server-side. Format dates from those files and from GitHub with [relative-time.ts](src/lib/relative-time.ts), which renders an unreadable date as empty instead of throwing. See docs/features/provider-versions.md.

### Azure private endpoints: a Microsoft snapshot, resolved on the server

The Private Endpoints card does not read `azure.ts`: [private-endpoints.ts](src/lib/private-endpoints.ts) resolves each resource (its `resource/entity` type, or a parent listed in `RELATED_TARGETS`) against [private-endpoint-dns.json](src/app/data/private-endpoint-dns.json), a snapshot of Microsoft's private endpoint DNS page refreshed weekly by `python/refresh-private-endpoint-dns.py`. The resource route calls `getPrivateEndpoints` and passes the result to the sidebar, so the JSON never reaches the browser: client components import only `private-endpoint-types.ts`. `dnsConfiguration` is a fallback for a type the page does not list (`yarn validate:data` warns when it is redundant); retired and legacy resources get no card.

### Live prices

The sidebar's price card ([price-section.tsx](src/components/price-section.tsx)) calls `GET /api/pricing/[id]` ([route.ts](src/app/api/pricing/[id]/route.ts)), which [src/lib/pricing.ts](src/lib/pricing.ts) resolves: validate the region and currency against `PRICE_SOURCES`, pick the provider's source, build a `PriceSheet`, and keep it (and whole catalogues) in in-memory `TtlCache`s ([ttl-cache.ts](src/lib/ttl-cache.ts), `PRICING_CACHE_TTL_SECONDS`). Failures become `upstream-error` / `not-configured` / `too-large`; they never break the sheet.

- [src/lib/price-sources/](src/lib/price-sources/) reads one official API per provider (Azure Retail Prices, AWS Price List Bulk CSV, Google Cloud Billing Catalog with `GOOGLE_CLOUD_PRICING_API_KEY`, OVHcloud order catalog, Scaleway product catalog). These files are **self-contained**: they import only `./shared` and each other, never `@/…`, site modules or `process.env` (everything comes through `SourceContext`), so the planned multi-provider price database service (PostgreSQL, own container, e.g. `services/pricing/`) can reuse them as importers. `tests/pricing-edge-cases.test.mjs` enforces it.
- [src/lib/price-mappings/](src/lib/price-mappings/) is the only hand-written part: resource id → source query (plus `startingAt`, the base meters of the "from X / month" headline), and the region pickers. [price-catalog.ts](src/lib/price-catalog.ts) gathers them with `FREE_RESOURCES` and is client-safe.
- `yarn validate:data` reports `orphan-price-mapping` (error) and `no-price-mapping` (notice). How to map a resource or add a source: [docs/contributing/adding-prices.md](docs/contributing/adding-prices.md). Tests never hit the network: fetch is a double and real answers are trimmed into `tests/fixtures/pricing/`.

### Categories and colors

[src/app/constants.ts](src/app/constants.ts) defines the `Categories` enum; `categoryData` in [periodic-table.tsx](src/components/periodic-table.tsx) maps each category to a Tailwind class from `colorConfig` in [src/config.ts](src/config.ts). A category added to the enum without a `categoryData` entry renders cells with no background color, and a missing dictionary entry fails the type check.

### Assets and paths

Icons are referenced by an `icon` path string on each `Item`, resolved against `prefix` ([src/prefix.ts](src/prefix.ts) = `NEXT_PUBLIC_BASE_PATH`, empty by default) and served from `public/<provider>/icons/<Category>/`. An empty or missing icon falls back to `/default-icon.svg` (both in [column.tsx](src/components/column.tsx) and the sidebar).

`next.config.js` sets `images.unoptimized` with an `imgix` loader pointed at `onwardplatforms.github.io`; `output: 'export'` is commented out, and static export would break the `fs`-based snippet reads in the resource route.

### Server layer: runtime settings, tokens, MCP, REST API (`src/server/`)

Server-only modules shared by `/api/mcp`, the REST API `/api/v1/*`, `/api/generate` and the admin routes (overview: [docs/reference/architecture.md](docs/reference/architecture.md#server-layer-mcp-rest-api-and-admin); extension guide: [docs/contributing/api-extensions.md](docs/contributing/api-extensions.md)):

- [settings.ts](src/server/settings.ts): runtime settings (switches, access modes, rate limits of `mcp`, `api`, `chat`, `usage`). Environment variables give the defaults; `/admin` saves overrides (zod-validated, pruned back to the defaults) in `<DATA_DIR>/settings.json` or in memory. Read them per request with `getSettings()`, never at module load. Never store a secret there.
- [tokens.ts](src/server/tokens.ts): API tokens from `API_TOKENS` and from `/admin`; only SHA-256 hashes are kept (memory and `tokens.json`), lookups compare every hash in constant time, a created secret is returned once.
- [access.ts](src/server/access.ts): `protect()` applies switch (404) → origin (403, MCP) → Bearer token (401 in token mode) → per-client fixed-window rate limit (429); also `jsonResponse` / `errorResponse`.
- [call-log.ts](src/server/call-log.ts): every MCP, REST, chat and admin call plus settings changes (token names, never values; addresses as salted hashes), ring buffer + counters + optional rotated `calls.jsonl`.
- [rest-api.ts](src/server/rest-api.ts): the `restRoutes` registry from which the route handlers (`export const GET = restHandler('<name>')` in `src/app/api/v1/**/route.ts`) and `/api/v1/openapi.json` are both built; `tests/rest-api.test.mjs` checks route files against the registry. [catalog-views.ts](src/server/catalog-views.ts) holds the JSON shared with the MCP tools.
- [admin-auth.ts](src/server/admin-auth.ts) (404 without `ADMIN_PASSWORD`, same origin, JSON only, size cap, rate limit, constant-time password) guards `/api/admin/{audit,settings,tokens}`; [admin-status.ts](src/server/admin-status.ts) builds the status and warnings of the *API, MCP and features* section ([access-panel.tsx](src/app/admin/access-panel.tsx)).
- The browser learns the switches from `GET /api/settings/public` ([public-settings.ts](src/server/public-settings.ts), `usePublicSettings()` in [src/lib/use-public-settings.ts](src/lib/use-public-settings.ts)): the Connect an agent button, the chat panel and the Umami script follow it.
- State is per process ([singleton.ts](src/server/singleton.ts) on `globalThis`, shared by the App and Pages Router bundles); tests reset it with `resetProcessSingleton()`. `DATA_DIR` must not be inside `public/` (refused); Docker Compose mounts the `app-data` volume there.
- Route files may only export Next route fields (`GET`, `POST`, `runtime`, `dynamic`...): helpers go in `src/server/`. Planned extension points (marked `EXTENSION POINT` in the code): `GET /api/v1/resources/{id}/price` and a `get_price` MCP tool once pricing is merged; AI provider and model of the chat as `chat` settings.

### Configuration and env-gated features

- `src/config.ts` reads `NEXT_PUBLIC_SHOW_{GITHUB,LINKEDIN,TWITTER,DOCS}` and `NEXT_PUBLIC_{GITHUB,LINKEDIN,TWITTER,DOCS}_URL` to show/hide/retarget the header and share links. Because Next inlines `NEXT_PUBLIC_*` at build time, every variable must be referenced literally — never through a computed key.
- `src/lib/logger.ts` is the shared leveled logger (`NEXT_PUBLIC_LOG_LEVEL`, `warn` in production).
- AI chat ([chatbox.tsx](src/components/chatbox.tsx) → [src/pages/api/generate.tsx](src/pages/api/generate.tsx), a Pages-Router API route proxying streamed OpenAI completions) is off by default (runtime setting `chat.enabled`: `CHAT_ENABLED`, else `ENABLE_CHAT = false` in `constants.ts`) and needs `OPENAI_API_KEY`; its per-visitor quota uses `createQuota` of [chat-quota.ts](src/server/chat-quota.ts) through the shared limiter (in-memory counters, 429 with `Retry-After`).
- MCP server for coding agents: `POST /api/mcp` ([route.ts](src/app/api/mcp/route.ts), stateless Streamable HTTP) serves the tools of [catalog-mcp.ts](src/server/catalog-mcp.ts) over [src/lib/catalog.ts](src/lib/catalog.ts); off unless the runtime setting `mcp.enabled` is on (`MCP_ENABLED`, else `NEXT_PUBLIC_ENABLE_MCP`, or `/admin`). See the server layer below.
- Usage tracking ([analytics.ts](src/lib/analytics.ts) in the browser, [src/server/usage.ts](src/server/usage.ts) for the MCP and chat routes) posts to a self-hosted Umami, off unless `NEXT_PUBLIC_UMAMI_SCRIPT_URL` and `NEXT_PUBLIC_UMAMI_WEBSITE_ID` are set, and pausable at runtime (`usage.enabled`: `USAGE_TRACKING_ENABLED` or `/admin`); event names live in `UsageEvent`. Google Analytics in `layout.tsx` is loaded only when `GA_TRACKING_ID` is set (read at build time for the static pages).
- PNG export ([download.tsx](src/components/download.tsx)) waits for every `<img>` of `#exportable-table-container` to settle, then rasterizes it with html2canvas — any DOM change to that container's id affects the exported image. Only the visible view is mounted, so it alone carries that id; its `data-export-name` names the PNG.
- Live prices are on by default (`PRICING_ENABLED`), see "Live prices" above.
- `.env.example` documents every variable; the reference is [docs/reference/environment-variables.md](docs/reference/environment-variables.md).

## Updating the project

When asked to *update* the project (« mets à jour »), walk [docs/contributing/maintenance.md](docs/contributing/maintenance.md): it lists every check that is still manual (data warnings, the weekly snippet PR, new and retired services, preview API versions, icons, dependencies, API access and tokens, docs). Report what each step found and add a step there whenever something new needs a human.

## Conventions

- Source code, comments and UI strings are in **English**; French UI text lives in the `fr` dictionary.
- [TODO.md](TODO.md) is written in **French** (it is the owner's working list) and is not part of the MkDocs site.
- The `docs/` pages are written **once, in English**; `mkdocs-static-i18n` serves the French site under `/fr/` with fallback, and a page is only translated when a `*.fr.md` sibling exists. Do not re-add the manual `*Dernière mise à jour*` footers: `mkdocs-git-revision-date-localized` generates them from the git history.
- Step-by-step procedures live in `.claude/skills/<name>/SKILL.md` (`add-cloud-resource`, `add-cloud-provider`, `docs-and-i18n`, `yarn-workflow`): Claude Code loads them when the task matches, other agents can read them. They link here instead of repeating this file.
