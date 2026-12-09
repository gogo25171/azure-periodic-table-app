# Architecture

## The page is rendered by the layout

`src/app/page.tsx` is an empty fragment. The whole table lives in the root
layout, which wraps `{children}` in the theme, language and cloud provider
providers, then in `TableWrapper`.

```mermaid
flowchart TD
    L["app/layout.tsx"] --> TP["ThemeProvider"]
    TP --> LP["LanguageProvider"]
    LP --> CP["CloudProviderProvider"]
    CP --> TW["TableWrapper (client)"]
    TW --> H["Header + provider and language selectors"]
    TW --> TB["Topbar: search, filters, view selector, share, export"]
    TW --> PT["PeriodicTable > Column > Cell (table view)"]
    TW --> MM["Mindmap (mindmap view)"]
    TW --> CH["children"]
    CH --> R["/resource/[id] > Sidebar"]
    CH --> RD["/resource/[id]/details > ResourceDetails (standalone)"]
    CH --> A["/admin > dashboard"]
```

`NavigationProgress` sits at the same level: the App Router exposes no
navigation events (Next 13 to 15), so it watches link clicks and completes when the
pathname changes. Combined with `resource/[id]/loading.tsx`, which renders a
skeleton sidebar, it removes the "frozen page" effect while a server component
is being rendered.

Two consequences:

- Clicking a cell is a **shallow navigation**: `/resource/[id]` renders the
  sidebar *on top of* the table, which stays mounted. `ConditionalLink`
  (`src/lib/ConditionalLink.tsx`) wraps every cell.
- A standalone page such as `/admin` or `/resource/[id]/details` has to opt
  out. `TableWrapper` checks the pathname with `isStandalonePath`
  (`src/lib/routes.ts`) and renders only `children` for those routes.

## Data flow

```mermaid
flowchart LR
    D["src/app/data/&lt;provider&gt;.ts"] --> TW["TableWrapper"]
    TW --> PT["PeriodicTable or Mindmap"]
    D --> RR["resource/[id]/page.tsx (server)"]
    FS["public/&lt;provider&gt;/code/**"] --> RR
    D --> RD["resource/[id]/details/page.tsx (build time)"]
    FS --> RD
    RR --> SB["Sidebar (client)"]
    D --> AU["lib/data-audit.ts"]
    AU --> API["/api/admin/audit"]
    AU --> CLI["scripts/validate-data.mjs"]
    PM["lib/price-mappings/*"] --> PR["lib/pricing.ts (cache)"]
    PS["lib/price-sources/*"] --> PR
    PR --> PAPI["/api/pricing/[id]"]
    PAPI --> SB
```

- Every provider module exports the same three things: `Item`, `ColumnType` and
  `columns`. The types are duplicated verbatim in each file; the rest of the
  application imports them from `@/app/data/azure`.
- `columns` **is** the visual layout: one entry per vertical column, in render
  order.
- The resource routes resolve the id across all providers
  (`src/lib/resource-catalog.ts`), then override the code snippets with the
  files found under `public/<provider>/code/` (`src/lib/resource-code.ts`):
  on request for the side panel, at build time for the detailed page (see
  [Resource pages](../features/resource-pages.md)).
- The audit rules are written once and consumed both by the API route (with the
  filesystem check for icons) and by the CLI, which loads the TypeScript
  through `scripts/lib/load-ts.mjs`.
- Live prices are read by the server from each provider's official pricing
  API (`src/lib/price-sources/`, self-contained so a future price database
  importer can reuse them), filtered by the hand-written mappings of
  `src/lib/price-mappings/`, cached in memory by `src/lib/pricing.ts` and
  served by `/api/pricing/[id]` to the price card of the sidebar. See
  [Pricing](../features/pricing.md).

## Server layer: MCP, REST API and admin

`src/server/` holds the code that only runs on the server and is shared by the
MCP route, the REST API, the chat route and the admin routes.

```mermaid
flowchart LR
    C["lib/catalog.ts"] --> V["server/catalog-views.ts"]
    V --> MCP["/api/mcp (catalog-mcp.ts)"]
    V --> REST["/api/v1/* (rest-api.ts)"]
    MCP --> P["server/access.ts: switch, origin, token, rate limit"]
    REST --> P
    P --> ST["server/settings.ts"]
    P --> TK["server/tokens.ts"]
    P --> LG["server/call-log.ts"]
    ADM["/api/admin/{settings,tokens}"] --> ST
    ADM --> TK
    ADM --> LG
    ST --> PUB["/api/settings/public"]
    PUB --> UI["Connect an agent, chat panel, Umami script"]
    ST --> DD["DATA_DIR: settings.json, tokens.json, calls.jsonl"]
    TK --> DD
    LG --> DD
```

- **Runtime settings** (`settings.ts`) take their defaults from the
  environment and the overrides saved from `/admin`; routes read them per
  request with `getSettings()`, so a change needs no restart or rebuild.
- **Tokens** (`tokens.ts`) come from `API_TOKENS` and from `/admin`; only
  SHA-256 hashes are kept.
- **State is per process** (`singleton.ts` keeps one copy on `globalThis`
  for the App Router and Pages Router bundles): run one instance.
- The REST routes are one registry (`restRoutes`) from which the handlers and
  the OpenAPI document are both built.

See [Access, tokens and runtime settings](../features/access-control.md),
[REST API](../features/rest-api.md) and
[Extending the API and the admin](../contributing/api-extensions.md).

## Directory map

| Path | Role |
| --- | --- |
| `src/app/data/` | One dataset per provider. |
| `src/app/constants.ts` | `Categories` enum and `ENABLE_CHAT` (default of `CHAT_ENABLED`). |
| `src/config.ts` | Site configuration, social links, category colours. |
| `src/i18n/` | Dictionaries and language context. |
| `src/lib/data-audit.ts` | Dataset rules shared by the dashboard and the CLI. |
| `src/lib/logger.ts` | Leveled logger driven by `NEXT_PUBLIC_LOG_LEVEL`. |
| `src/server/` | Server-only layer: runtime settings, tokens, access checks, call log, MCP tools, REST registry, admin checks. |
| `src/app/api/` | Route handlers: `mcp`, `v1/*` (REST), `admin/*`, `settings/public`; `src/pages/api/generate.tsx` is the chat. |
| `src/lib/price-sources/` | Readers of the official pricing APIs, one per provider; they import nothing outside their folder. |
| `src/lib/price-mappings/` | Hand-written resource → pricing API mappings and region pickers. |
| `src/lib/price-catalog.ts`, `src/lib/pricing.ts` | What the price card can ask for, and the server-side request handling and cache. |
| `src/components/` | UI, including `table-wrapper.tsx` and `sidebar.tsx`. |
| `scripts/` | Node CLIs: data checks, resource and provider scaffolding, dependencies. |
| `python/` | Terraform snippet collectors. |
| `public/<provider>/` | Icons and generated code snippets. |
