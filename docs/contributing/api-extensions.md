# Extending the API and the admin

The MCP server, the REST API, the chat and the admin page share one server
layer under `src/server/`. Each extension below is a registry entry or a
schema field: the access mode, the rate limit, the call log, the OpenAPI
document and the admin page follow without extra code.

## The server layer

```mermaid
flowchart LR
    MCP["/api/mcp"] --> P["protect()<br/>src/server/access.ts"]
    REST["/api/v1/*"] --> H["restHandler()<br/>src/server/rest-api.ts"] --> P
    P --> S["settings<br/>src/server/settings.ts"]
    P --> T["tokens<br/>src/server/tokens.ts"]
    P --> L["call log<br/>src/server/call-log.ts"]
    MCP --> V["catalog views<br/>src/server/catalog-views.ts"]
    H --> V
    ADMIN["/api/admin/*"] --> A["authorizeAdmin()<br/>src/server/admin-auth.ts"]
    ADMIN --> S
    ADMIN --> T
    S --> D["DATA_DIR<br/>settings.json, tokens.json, calls.jsonl"]
    T --> D
    L --> D
```

Rules that hold everywhere:

- **Never put a secret in the settings store.** `settings.json` is plain JSON
  and the admin page shows every value. API keys stay in environment
  variables; the admin page only says whether one is set.
- Token values and passwords never reach a log, an answer other than the
  creation of a token, or `GET /api/settings/public`. Tests check it.
- Route files under `src/app/api/` may only export Next route fields
  (`GET`, `POST`, `runtime`, `dynamic`...): keep helpers in `src/server/`.
- Server state lives in `processSingleton()` (`src/server/singleton.ts`), so
  App Router and Pages Router routes share one copy; tests reset it with
  `resetProcessSingleton()`.

## Adding a REST route

1. Add an entry to `restRoutes` in `src/server/rest-api.ts`: `name` (the key,
   also the `operationId` and the name in the call log), `path` below
   `/api/v1`, `summary`, zod schemas for `params` and `query` (they validate
   the request **and** generate the OpenAPI parameters), the JSON schema of the
   answer (add shared shapes to `schemas`), the extra error statuses and
   `handle`. Throw `new RestError(status, code, message)` for an expected
   error.
2. Create `src/app/api/v1/<path>/route.ts` (`[id]` for a `{id}` segment):

    ```ts
    import { restHandler } from '@/server/rest-api';

    export const runtime = 'nodejs';
    export const dynamic = 'force-dynamic';

    export const GET = restHandler('<name>');
    ```

3. Document the route in `docs/features/rest-api.md`. `tests/rest-api.test.mjs`
   fails until the route file and the registry entry match; add tests for the
   answers of the new route there.

Reuse the views of `src/server/catalog-views.ts` when the MCP server answers
the same question, so both keep the same JSON.

## Adding an MCP tool

Add an entry to `catalogTools` in `src/server/catalog-mcp.ts` (`name`,
`title`, `description`, zod `inputSchema`, `run`). The route registers it,
logs each call under its name and applies the switch, access mode and rate
limit of the MCP surface. Update the tool list asserted in
`tests/mcp.test.mjs` and the table of `docs/features/mcp.md`.

## Adding a runtime setting

1. Add the field to `settingsSchema` **and** `settingsPatchSchema` in
   `src/server/settings.ts` (the second one is the partial shape the admin may
   send and the file may hold).
2. Give it an environment default in `settingsDefaults()`; document the
   variable in `.env.example` and `docs/reference/environment-variables.md`.
3. Read it per request with `getSettings()`, never at module load, so a change
   applies without a restart.
4. If the browser needs it, add the field to `PublicSettings`
   (`src/lib/public-settings.ts`), to `publicSettings()` and
   `parsePublicSettings()`, and read it with `usePublicSettings()`. Only
   switches belong there.
5. Add the control to `src/app/admin/access-panel.tsx`, with its labels in both
   dictionaries.

Validation, the diff written to the audit log, pruning of values equal to the
default and persistence follow from the schema. Cover the default, the
override and an invalid value in `tests/settings.test.mjs`.

## Planned: prices

The pricing work (official price APIs, `src/lib/pricing.ts`, a server cache)
lands on another branch. Once it is merged:

- **REST**: add `getResourcePrice` to `restRoutes`, path
  `/resources/{id}/price`, `params: idParams`, an optional `region` query
  parameter, `errors: [404]`, a `Price` schema in `schemas`, and the route file
  `src/app/api/v1/resources/[id]/price/route.ts`. The commented entry at the
  end of `restRoutes` gives the shape.
- **MCP**: add a `get_price` tool to `catalogTools` (input `{ id, region? }`)
  that calls the same lookup, so both answer the same JSON. The marker at the
  end of the list says where.
- Both inherit the switches, tokens, limits and call log. If price lookups
  call slow or paid upstream APIs, give them a lower limit: either a separate
  surface in the settings (`pricing: { rateLimit }`) or a stricter limiter key
  in the handler.

## Planned: AI providers for the chat

The chat route (`src/pages/api/generate.tsx`) already reads its switch and
quota from `getSettings().chat` on every request. To choose the AI provider
and model from the admin page:

1. Isolate a small adapter per provider under `src/lib/ai/` (OpenAI,
   Anthropic, Gemini, Mistral, Azure OpenAI, Ollama...) exposing one
   `stream(messages, options)` function.
2. Add `provider` (an enum of the adapters) and `model` (a bounded string),
   optionally `maxTokens`, to `chat` in both settings schemas, with defaults
   from `AI_PROVIDER` / `AI_MODEL`.
3. Keep the keys in the environment (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`...).
   Replace `chatConfigured()` in `src/server/public-settings.ts` with "the key
   of the selected provider is set", and add to `adminStatus()` the list of
   providers with a boolean `keyConfigured` each, never the value.
4. Make the route pick the model, `max_tokens` and the system prompt from the
   settings instead of trusting the browser body.
5. Add the selectors to the chat block of `access-panel.tsx`.

The markers `EXTENSION POINT` in `src/server/settings.ts` and
`src/server/public-settings.ts` point at the places to change.
