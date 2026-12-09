# Environment variables

Copy `.env.example` to `.env.local` and keep only the lines you change; every
variable has a working default.

## Client side (`NEXT_PUBLIC_*`)

These are inlined in the browser bundle at build time. Never put a secret here.

| Variable | Default | Description |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_TITLE` | `Onward Platforms` | Name displayed next to the logo. |
| `NEXT_PUBLIC_SHOW_BRAND` | `true` | Shows the branding block (logo + title) of the header. |
| `NEXT_PUBLIC_SHOW_BRAND_LOGO` | `true` | Shows the logo of that block. |
| `NEXT_PUBLIC_SHOW_BRAND_TITLE` | `true` | Shows the title of that block. |
| `NEXT_PUBLIC_BRAND_LOGO_URL` | *(empty)* | Image served from `public/` used instead of the default icon, e.g. `/my-logo.svg`. |
| `NEXT_PUBLIC_BRAND_URL` | *(empty)* | Makes the branding block a link. |
| `NEXT_PUBLIC_SITE_URL` | `https://azureperiodictable.com/` | URL copied by the share button, also the base of the resource links returned by the MCP server. |
| `NEXT_PUBLIC_BASE_PATH` | *(empty)* | Prefix used to resolve icons and assets when hosted under a sub-directory. |
| `NEXT_PUBLIC_SHOW_GITHUB` | `true` | Shows the GitHub icon. |
| `NEXT_PUBLIC_SHOW_LINKEDIN` | `true` | Shows the LinkedIn icon (header and share popover). |
| `NEXT_PUBLIC_SHOW_TWITTER` | `true` | Shows the Twitter icon (header and share popover). |
| `NEXT_PUBLIC_SHOW_DOCS` | `false` | Shows a link to the documentation. |
| `NEXT_PUBLIC_GITHUB_URL` | project repository | Target of the GitHub icon. |
| `NEXT_PUBLIC_LINKEDIN_URL` | author profile | Target of the LinkedIn icon. |
| `NEXT_PUBLIC_TWITTER_URL` | author profile | Target of the Twitter icon. |
| `NEXT_PUBLIC_DOCS_URL` | GitHub Pages site | Target of the documentation icon. |
| `NEXT_PUBLIC_DEFAULT_LANGUAGE` | `en` | Language of the first render (`en` or `fr`). |
| `NEXT_PUBLIC_LOG_LEVEL` | `info` in dev, `warn` in prod | `silent`, `error`, `warn`, `info` or `debug`. |
| `NEXT_PUBLIC_ENABLE_MCP` | `false` | Older build-time switch of the MCP server, now only the default of `MCP_ENABLED` (prefer that one: it needs no rebuild). See [MCP server](../features/mcp.md). |
| `NEXT_PUBLIC_UMAMI_SCRIPT_URL` | *(empty)* | Address of the tracking script of your Umami instance, e.g. `https://stats.example.com/script.js`. With the next variable, turns usage tracking on. See [Usage tracking](../features/usage-tracking.md). |
| `NEXT_PUBLIC_UMAMI_WEBSITE_ID` | *(empty)* | Id of the website in Umami. Both variables are needed; the API routes read them too, to post the MCP and chat events. `USAGE_TRACKING_ENABLED` and the admin page can then switch tracking off at runtime. |

Boolean variables accept `true/1/yes/on` and `false/0/no/off`; anything else
falls back to the default.

## Server side

| Variable | Default | Description |
| --- | --- | --- |
| `ADMIN_PASSWORD` | *(empty)* | Password of the `/admin` dashboard. Empty means disabled: `/admin` and `/api/admin/*` answer 404. |
| `GITHUB_TOKEN` | *(empty)* | Read-only GitHub token (Actions, Pull requests) for the *Scheduled tasks* section of `/admin`: latest workflow runs and snippet pull requests. Empty shows only the schedules. |
| `GITHUB_REPOSITORY` | from `NEXT_PUBLIC_GITHUB_URL` | `owner/repo` whose workflow runs `/admin` lists. |
| `OPENAI_API_KEY` | *(empty)* | Needed by the AI chat: the panel only shows when the chat switch is on and this key is set. |
| `CLIENT_IP_HEADER` | *(empty)* | Header written by your reverse proxy with the client address (e.g. `x-forwarded-for`, `cf-connecting-ip`); its last address identifies the client for the chat quota and the MCP / API / admin rate limits. Empty uses the TCP peer (chat) or the last `X-Forwarded-For` address (App Router routes), which a client reaching Next directly can forge. |
| `CHAT_CLIENT_IP_HEADER` | *(empty)* | Older name of `CLIENT_IP_HEADER`, used when that one is empty. |
| `DATA_DIR` | *(empty)* | Writable directory for the runtime state: `settings.json` (settings saved from `/admin`), `tokens.json` (API tokens created there, as SHA-256 hashes) and `calls.jsonl` (call log). Absolute or relative to the app directory; refused inside `public/`. Empty keeps everything in memory, lost on restart. Docker Compose sets it to a named volume. See [Access, tokens and runtime settings](../features/access-control.md). |
| `API_TOKENS` | *(empty)* | API tokens configured as code, comma-separated: `name:secret` (secret of 16+ characters) or `name:sha256:<64 hex>` (the hash only). Names appear in the log and on the admin page, never the secrets. Tokens created from `/admin` add to these. |
| `CALL_LOG_SIZE` | `200` | Entries of the call log kept in memory for the admin page (at most 10000). |
| `CALL_LOG_MAX_BYTES` | `5242880` | Size beyond which `calls.jsonl` is renamed to `calls.jsonl.1` (replacing the previous one) and started again. |
| `GA_TRACKING_ID` | *(empty)* | Google Analytics measurement id; empty loads no Google script. Read when the pages render, so during the build for the static ones: set it before building. |
| `PRICING_ENABLED` | `true` | Live list prices in the resource sheet; `false` turns them off and `/api/pricing/*` answers `disabled`. See [Pricing](../features/pricing.md). |
| `PRICING_CACHE_TTL_SECONDS` | `86400` | Lifetime of the in-memory price caches (catalogues and price sheets); `0` disables them. |
| `PRICING_AWS_MAX_OFFER_MB` | `400` | Largest AWS Price List offer file downloaded. `AmazonEC2` weighs 170 to 300 MB per region; `64` leaves EC2, EBS and NAT gateway prices out. |
| `GOOGLE_CLOUD_PRICING_API_KEY` | *(empty)* | Cloud Billing Catalog API key. Empty: Google Cloud sheets show the pricing page link only. |

## Runtime settings

These give the **defaults** of the settings the admin page can change without
a redeploy (see [Access, tokens and runtime settings](../features/access-control.md)).
A value saved from `/admin` wins over its variable until *Back to the
environment defaults*. They are read when the server starts.

| Variable | Default | Description |
| --- | --- | --- |
| `MCP_ENABLED` | `NEXT_PUBLIC_ENABLE_MCP`, else `false` | Turns on the MCP server (`POST /api/mcp`) and the "Connect an agent" button. |
| `MCP_ACCESS` | `public` | `public`, or `token` to require `Authorization: Bearer <token>`. |
| `MCP_RATE_LIMIT_PER_MINUTE` | `60` | MCP requests per client (token, or anonymised address) per minute. |
| `MCP_RATE_LIMIT_PER_DAY` | `5000` | MCP requests per client per day. |
| `API_ENABLED` | `false` | Turns on the REST API (`/api/v1/*`). See [REST API](../features/rest-api.md). |
| `API_ACCESS` | `public` | `public` or `token`, as for the MCP server. |
| `API_RATE_LIMIT_PER_MINUTE` | `60` | REST API requests per client per minute. |
| `API_RATE_LIMIT_PER_DAY` | `5000` | REST API requests per client per day. |
| `CHAT_ENABLED` | `ENABLE_CHAT` (`false`) | Turns on the AI chat (`/api/generate` and the panel); also needs `OPENAI_API_KEY`. |
| `CHAT_QUOTA_PER_MINUTE` | `5` | Questions a visitor may ask the AI chat per minute (429 beyond). |
| `CHAT_QUOTA_PER_DAY` | `20` | Questions a visitor may ask the AI chat per day. |
| `USAGE_TRACKING_ENABLED` | `true` | Runtime switch of usage tracking; effective only when the `NEXT_PUBLIC_UMAMI_*` variables are set. |

Limits must be positive integers; anything else falls back to the default.

## Code level switches

Some flags live in the code rather than in the environment:

| Constant | File | Description |
| --- | --- | --- |
| `ENABLE_CHAT` | `src/app/constants.ts` | Default of `CHAT_ENABLED` when that variable is empty. |
| `Categories` | `src/app/constants.ts` | List of categories shared by all providers. |
| `colorConfig` | `src/config.ts` | Tailwind colour of each category. |
