# REST API

The app can serve its catalog as a small read-only JSON API under `/api/v1`:
the same data as the table and the [MCP server](mcp.md) (naming rules,
resource types, Terraform resources, Azure private endpoint DNS zones, code
examples), for scripts, CI jobs or other sites' back ends.

## Enabling it

The API is **off by default**: every `/api/v1/*` route answers `404` as if it
did not exist. Turn it on in one of two ways:

- from the [admin page](access-control.md) (`/admin`, section *API, MCP and
  features*), which applies at once, without a restart;
- with environment variables, read when the server starts:

```bash
API_ENABLED=true
API_ACCESS=public          # or token
API_RATE_LIMIT_PER_MINUTE=60
API_RATE_LIMIT_PER_DAY=5000
```

A value saved from the admin page wins over its variable; *Back to the
environment defaults* drops every saved value. See
[Access, tokens and runtime settings](access-control.md) for the access modes,
the tokens and the rate limits, which the MCP server shares.

Set `NEXT_PUBLIC_SITE_URL` to the public address of the site: the resource
links and the `servers` entry of the OpenAPI document are built from it
(otherwise from the `Host` / `X-Forwarded-*` headers of the request).

## Routes

| Route | Description |
| --- | --- |
| `GET /api/v1/providers` | The providers with their id, display name and number of resources. |
| `GET /api/v1/resources` | Search. `q` (free text: name, abbreviation, category, Azure or Terraform resource type), `provider` (a provider id), `limit` (1-100, default 20), `offset` (default 0). Without `q`, lists the catalog in display order. |
| `GET /api/v1/resources/{id}` | One resource: description, documentation and pricing links, naming rules, resource type, Terraform resource, lifecycle and, for Azure, the private endpoint DNS zones. `cloud` (`Commercial`, `Government`, `China`) restricts the DNS zones; `example` (`terraform`, `bicep`, `arm`) adds the code snippet. |
| `GET /api/v1/openapi.json` | The [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.0) description of these routes. Readable without a token even in token mode (still rate limited). |

The search ranks results like the MCP tool `search_resources`: an exact match on
a field first, then a partial match, then queries whose every word appears
somewhere. The `total` field of the answer counts every match, so `offset`
pages through them.

```bash
curl -s 'http://localhost:3000/api/v1/resources?q=storage&provider=azure&limit=5'
curl -s 'http://localhost:3000/api/v1/resources/storage-account?example=terraform'
```

In token mode, add the token:

```bash
curl -s -H "Authorization: Bearer $CLOUD_TABLE_TOKEN" http://localhost:3000/api/v1/providers
```

## Answers and errors

Answers are JSON with `Cache-Control: no-store`. Errors share one shape:

```json
{ "error": { "code": "rate_limited", "message": "Too many requests, retry in 42 s." } }
```

| Status | Code | When |
| --- | --- | --- |
| 400 | `invalid_request` | A parameter fails validation (unknown provider, `limit` out of range...). The message names the parameter. |
| 401 | `unauthorized` | Token mode, and no valid `Authorization: Bearer <token>`. The answer carries `WWW-Authenticate: Bearer`. |
| 404 | `not_found` | Unknown resource id, or the API is off (every route then answers 404). |
| 429 | `rate_limited` | The client spent its budget; `Retry-After` gives the seconds to wait. |
| 500 | `internal_error` | Unexpected failure; the details only go to the server log. |

Unknown query parameters are ignored. Only `GET` is implemented; other methods
answer `405`. No CORS header is sent: call the API from a server, a script or
the command line, not from the JavaScript of another site.

## OpenAPI document

`/api/v1/openapi.json` is generated at request time from the same registry
that the route handlers use (`restRoutes` in `src/server/rest-api.ts`): paths,
parameters (from the zod schemas that validate them), answer schemas and error
statuses cannot drift from the code. Its `security` follows the current mode:
in token mode the Bearer token is required, in public mode it is optional (a
valid token then only names the caller in the log and gives it its own rate
limit). `tests/rest-api.test.mjs` checks that every route file under
`src/app/api/v1/` has an entry in the registry and the reverse.

Import it into Postman, Insomnia or an OpenAPI client generator, or browse it
with any Swagger UI pointed at the URL.

## Call log

Each answered call is recorded with its time, route name (the `operationId`),
client (`User-Agent`), token name (never its value), anonymised address,
status and duration. Refused calls (401, 429) are recorded too; nothing is
recorded while the API is off. The admin page shows the counters and the latest
calls; see [Call log](access-control.md#call-log).

## Coming later

- `GET /api/v1/resources/{id}/price`, once the pricing work (official price
  APIs with a server cache) is merged. The registry already marks where it
  goes: see [Extending the API and the admin](../contributing/api-extensions.md).

## Code map

| File | Role |
| --- | --- |
| `src/server/rest-api.ts` | Route registry, parameter validation, OpenAPI generation, the shared handler (access, parsing, errors, log). |
| `src/server/catalog-views.ts` | JSON views of the catalog, shared with the MCP tools. |
| `src/server/access.ts` | Access mode, token check, rate limit, error answers. |
| `src/app/api/v1/**/route.ts` | One line each: `export const GET = restHandler('<name>')`. |
