# Access, tokens and runtime settings

The [admin page](admin.md) has a second section, **API, MCP and features**,
that runs the site without a redeploy:

- switches for the [MCP server](mcp.md), the [REST API](rest-api.md), the AI
  chat and [usage tracking](usage-tracking.md);
- the access mode and the rate limits of the MCP server and the REST API;
- the API tokens: create, list, revoke;
- the call log: counters and latest calls, plus every settings change.

It appears under the data report once you unlock `/admin` with
`ADMIN_PASSWORD`. Without that variable, `/admin` and every `/api/admin/*`
route answer `404`, and the settings can only come from the environment.

## Where the settings come from

Every setting has an environment variable that gives its default (see the
[reference](../reference/environment-variables.md#runtime-settings)). A value
saved from the admin page wins over its variable; only the values that differ
from the default are stored, so an untouched setting keeps following its
variable. *Back to the environment defaults* drops every saved value.

| Setting | Variable | Default |
| --- | --- | --- |
| MCP server on | `MCP_ENABLED`, then the build-time `NEXT_PUBLIC_ENABLE_MCP` | off |
| MCP access | `MCP_ACCESS` (`public` or `token`) | `public` |
| MCP calls per minute / day | `MCP_RATE_LIMIT_PER_MINUTE`, `MCP_RATE_LIMIT_PER_DAY` | 60 / 5000 |
| REST API on | `API_ENABLED` | off |
| REST API access | `API_ACCESS` | `public` |
| REST API calls per minute / day | `API_RATE_LIMIT_PER_MINUTE`, `API_RATE_LIMIT_PER_DAY` | 60 / 5000 |
| AI chat on | `CHAT_ENABLED`, then `ENABLE_CHAT` in `src/app/constants.ts` | off |
| Chat questions per minute / day | `CHAT_QUOTA_PER_MINUTE`, `CHAT_QUOTA_PER_DAY` | 5 / 20 |
| Usage tracking on | `USAGE_TRACKING_ENABLED` | on (effective only when Umami is configured) |

Changes apply to the next request. The page learns the switches from
`GET /api/settings/public`, which only tells whether each feature is on and,
for the MCP server and the API, whether a token is needed: no limit, token
name, path or secret. The "Connect an agent" button, the chat panel and the
Umami script follow it, so the browser bundle no longer needs a rebuild to
show or hide them. The chat only shows when its switch is on **and** the
server has an AI key.

### Keeping the settings across restarts

Saved settings live in memory unless `DATA_DIR` points at a writable
directory:

```bash
DATA_DIR=/var/lib/periodic-table   # absolute, or relative to the app directory
```

The server then keeps there:

| File | Content |
| --- | --- |
| `settings.json` | The saved settings (overrides only), with a version and the time of the last change. |
| `tokens.json` | The tokens created from the admin page: name, SHA-256 hash, first characters and creation time. Never a secret. |
| `calls.jsonl` | The call log, one JSON object per line, rotated to `calls.jsonl.1` beyond `CALL_LOG_MAX_BYTES` (5 MB). |

Files are written atomically (temporary file, then rename) with mode `0600`.
A `DATA_DIR` inside `public/` is refused, since Next would serve it to anyone.
A file that cannot be read is ignored and reported on the admin page: the
environment defaults apply until the next save replaces it. The Docker Compose
setup mounts a named volume there (see [Docker](../deployment/docker.md)).

Each server process has its own copy of the settings, counters and rate
limits: run a single instance, or expect each instance to follow its own file
read at start-up.

## Access modes

The MCP server and the REST API each have three states:

| Mode | Behaviour |
| --- | --- |
| off | Every route answers `404`, as if it did not exist. Nothing is logged. |
| public | Anyone may call. A valid token is optional: it names the caller in the log and gives it its own rate limit. An unknown token is ignored. |
| token | `Authorization: Bearer <token>` with a valid token is required, otherwise `401` with `WWW-Authenticate: Bearer`. `/api/v1/openapi.json` stays readable without a token. |

The checks run in this order: switch (404), origin for the MCP route (403 for
a page of another site), token (401), rate limit (429 with `Retry-After`).

## API tokens

A token is a name and a secret. Two sources are merged:

- **Created from the admin page**: type a name (letters, digits, `.`, `_`,
  `-`, up to 40) and *Create a token*. The secret (`cpt_` followed by 43
  random characters, 256 bits) is shown **once**, in that answer: copy it
  then. The server only keeps its SHA-256 hash, in memory and in
  `tokens.json`. *Revoke* stops it at the next request. Up to 100 tokens.
- **`API_TOKENS`** in the environment, for deployments configured as code:
  comma-separated `name:secret` pairs (secret of 16 characters or more), or
  `name:sha256:<hex>` to give the hash only (the server cannot check the
  length of a secret it never sees: generate it randomly). These are hashed at start-up,
  listed as `API_TOKENS` on the admin page and cannot be revoked there: remove
  them from the variable and restart. Invalid entries are ignored and reported
  by name.

```bash
# A secret of your own, or its hash only
API_TOKENS=ci:<long random secret>,agent:sha256:<64 hexadecimal characters>
# A long random secret, and its hash to put in API_TOKENS without the secret itself
SECRET=$(openssl rand -base64 32)
printf %s "$SECRET" | sha256sum
```

A candidate token is hashed and compared with every stored hash in constant
time, so the response time reveals neither which token nearly matched nor the
length of a secret. Token values never reach the log, the admin page or the
public settings: only names do. The admin page shows when each token was last
used since the server started.

Clients send the token in the `Authorization` header:

```bash
claude mcp add --transport http cloud-table https://<your-site>/api/mcp \
  --header "Authorization: Bearer $CLOUD_TABLE_TOKEN"
codex mcp add cloud-table --url https://<your-site>/api/mcp --bearer-token-env-var CLOUD_TABLE_TOKEN
```

The "Connect an agent" dialog shows these commands when the MCP server is in
token mode.

## Rate limits

Each client gets a fixed window per minute and per day, per surface (MCP, REST
API, chat, admin): a client is its token name when it sent a valid one,
otherwise its anonymised address. Beyond the limit the answer is `429` with
`Retry-After`. Counters live in memory: they start again on restart, and when
the limits of a surface change. At most 100,000 clients are tracked per
surface; beyond, the oldest is forgotten, so a flood of forged addresses
cannot exhaust the memory.

The address comes from the header named by `CLIENT_IP_HEADER` (the last
address of its list, the one your reverse proxy appended), or
`CHAT_CLIENT_IP_HEADER` for older setups. Without it, App Router routes use
the last address of `X-Forwarded-For`, which `next start` fills from the
connection but a client reaching Next directly can forge: behind a reverse
proxy set `CLIENT_IP_HEADER`, and use the token mode for limits that cannot be
dodged. The admin page warns when the variable is missing.

The admin routes have their own fixed limit: 20 requests per minute and 500
per day per address, which slows down password guessing.

## Call log

Every call to the MCP server (each `initialize` and tool call), the REST API,
the chat and the admin routes is recorded with:

| Field | Content |
| --- | --- |
| `time` | When the request arrived. |
| `surface`, `name` | `mcp` and the tool, `api` and the route name, `chat`, or `admin` and the action. |
| `client` | MCP client name and version on `initialize`, otherwise the `User-Agent`, trimmed. |
| `token` | Name of the token used, never its value. |
| `ip` | First 16 hexadecimal characters of a salted SHA-256 of the address. The salt changes at every restart: the log cannot be joined across restarts or reversed. |
| `status`, `ok`, `durationMs` | HTTP status, success, duration. |

Settings changes, token creations and revocations are recorded as
`kind: "settings"` entries with the old and new values (a token appears by
name only). Each entry also goes to the server log as one JSON line (settings
changes at `warn` level, so they show with the production default).

The admin page shows the counters per surface and name since the server
started (calls, errors, 401/403, 429, average duration) and the latest 100
entries. The memory buffer holds `CALL_LOG_SIZE` entries (200 by default,
10,000 at most); with `DATA_DIR`, everything is also appended to
`calls.jsonl`.

## Admin authentication

There is no session and no cookie: each admin request carries the password in
its JSON body, so a page of another site has no credential to ride on. On top
of that an admin request must be JSON (a cross-site form cannot send that
without a CORS preflight, which is never granted), come from the site itself
when it has an `Origin`, stay under 16 KiB and under the rate limit. The
password is compared in constant time (both sides hashed first) and never
logged. Use a long random `ADMIN_PASSWORD`: the page warns below 12
characters.

## Admin routes

All are `POST` with a JSON body holding `password`; they answer `404` when
`ADMIN_PASSWORD` is empty.

| Route | `action` | Effect |
| --- | --- | --- |
| `/api/admin/settings` | `status` | Effective settings, defaults, saved overrides, storage state, tokens (names and metadata), warnings, counters and latest calls. |
| | `update` + `patch` | Validates a partial settings object (unknown keys and out-of-range values are refused with `400` and the list of issues), stores it, answers the new status and the changes. |
| | `reset` | Drops every saved value. |
| `/api/admin/tokens` | `list` | Token names and metadata. |
| | `create` + `name` | Creates a token; the answer holds `secret`, the only time it is sent. |
| | `revoke` + `name` | Revokes an admin-created token. |
| `/api/admin/audit` | (none) | The data report of the first section. |

## Code map

| File | Role |
| --- | --- |
| `src/server/settings.ts` | Settings schema, environment defaults, overrides, validation, persistence. |
| `src/server/tokens.ts` | Token store: hashing, constant-time lookup, creation, revocation, `API_TOKENS`. |
| `src/server/access.ts` | Access modes, Bearer token, client address, rate limiter, error answers. |
| `src/server/call-log.ts` | Call log: memory buffer, counters, JSONL file and rotation. |
| `src/server/admin-auth.ts` | Checks of the admin routes. |
| `src/server/admin-status.ts` | Status of the admin section and configuration warnings. |
| `src/server/data-dir.ts` | `DATA_DIR` resolution and atomic writes. |
| `src/server/public-settings.ts`, `src/lib/public-settings.ts`, `src/lib/use-public-settings.ts` | What the browser may know, and the hook that reads it. |
| `src/app/admin/access-panel.tsx` | The admin section. |
| `src/app/api/admin/{settings,tokens}/route.ts`, `src/app/api/settings/public/route.ts` | Routes. |
