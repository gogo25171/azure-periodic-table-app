# Configuration

Everything is configured through environment variables, in `.env.local` for a
local run or in the hosting platform settings. Start from `.env.example`.

!!! info "The NEXT_PUBLIC_ prefix"
    Variables prefixed with `NEXT_PUBLIC_` are inlined in the browser bundle at
    build time: restart `yarn dev` (or rebuild) after changing one. Variables
    without the prefix stay on the server — that is where `ADMIN_PASSWORD` and
    `OPENAI_API_KEY` belong.

## Branding block

The logo and the site name displayed on the left of the header are configurable:

```bash
NEXT_PUBLIC_SHOW_BRAND=false          # removes the logo and the title
NEXT_PUBLIC_SHOW_BRAND_LOGO=false     # keeps the title only
NEXT_PUBLIC_SHOW_BRAND_TITLE=false    # keeps the logo only
NEXT_PUBLIC_SITE_TITLE=My Cloud Table # changes the text
NEXT_PUBLIC_BRAND_LOGO_URL=/my-logo.svg
NEXT_PUBLIC_BRAND_URL=https://example.com
```

`NEXT_PUBLIC_BRAND_LOGO_URL` points at a file placed in `public/` (the path is
resolved against `NEXT_PUBLIC_BASE_PATH`), and `NEXT_PUBLIC_BRAND_URL` turns the
block into a link that opens in a new tab.

## Hiding the social icons

Each icon of the header (and of the share popover) can be hidden without
touching the code:

```bash
NEXT_PUBLIC_SHOW_GITHUB=false
NEXT_PUBLIC_SHOW_LINKEDIN=false
NEXT_PUBLIC_SHOW_TWITTER=false
NEXT_PUBLIC_SHOW_DOCS=true      # hidden by default
```

Accepted values are `true/1/yes/on` and `false/0/no/off`. An unset variable
keeps the default, so nothing disappears by accident.

## Changing where the icons point

```bash
NEXT_PUBLIC_GITHUB_URL=https://github.com/your-account/your-fork
NEXT_PUBLIC_LINKEDIN_URL=https://www.linkedin.com/in/your-profile/
NEXT_PUBLIC_TWITTER_URL=https://twitter.com/your-handle
NEXT_PUBLIC_DOCS_URL=https://your-account.github.io/your-fork/
```

The site title and the URL used by the share button follow the same pattern,
with `NEXT_PUBLIC_SITE_TITLE` and `NEXT_PUBLIC_SITE_URL`.

## Language

```bash
NEXT_PUBLIC_DEFAULT_LANGUAGE=fr   # en (default) or fr
```

This is the language of the first render only: the visitor's choice is stored
in their browser. See [Languages](../features/languages.md).

## Logs

```bash
NEXT_PUBLIC_LOG_LEVEL=debug       # silent | error | warn | info | debug
```

Defaults to `info` in development and `warn` in production.

## Admin dashboard

```bash
ADMIN_PASSWORD=a-long-random-password
```

Leaving it empty disables the dashboard: `/admin` and `/api/admin/*` answer
`404` and never run the checks. See [Admin dashboard](../features/admin.md).

Optionally, a read-only GitHub token lets the *Scheduled tasks* section list
the latest workflow runs and snippet pull requests:

```bash
GITHUB_TOKEN=github_pat_...
GITHUB_REPOSITORY=owner/repo     # defaults to NEXT_PUBLIC_GITHUB_URL
```

## AI chat

The chat panel of the resource sheet is off by default. Turn it on with
`CHAT_ENABLED=true` (or from the admin page) and provide an OpenAI key; the
panel only shows when both are set:

```bash
CHAT_ENABLED=true
OPENAI_API_KEY=sk-...
```

Every visitor gets a quota, checked by `/api/generate` before OpenAI is called:
5 questions per minute and 20 per day by default. Beyond it the route answers
`429` with a `Retry-After` header and the panel says when to try again.

```bash
CHAT_QUOTA_PER_MINUTE=5
CHAT_QUOTA_PER_DAY=20
# Behind a reverse proxy, the header it writes with the visitor address
# (CHAT_CLIENT_IP_HEADER, its older name, still works):
CLIENT_IP_HEADER=x-forwarded-for
```

Visitors are identified by the SHA-256 hash of their address, never the address
itself. Without `CLIENT_IP_HEADER` the TCP peer is used, which behind a
proxy is the proxy itself, so every visitor would share one quota. Only set the
header your own proxy writes: the last address of the list is used, the earlier
ones come from the client and can be forged.

The counters live in the memory of the Node.js process
(`src/server/chat-quota.ts`, through the shared limiter of
`src/server/access.ts`): they reset on restart and are not shared between
instances, which suits the single Docker container but not a serverless
deployment with many instances. The quota can also be changed from the admin
page.

## MCP server and REST API

```bash
MCP_ENABLED=true   # POST /api/mcp and the Connect an agent button
API_ENABLED=true   # GET /api/v1/*
```

Both are off by default and can also be switched from the admin page, along
with their access mode (public or token) and rate limits. See
[MCP server](../features/mcp.md), [REST API](../features/rest-api.md) and
[Access, tokens and runtime settings](../features/access-control.md).

## Runtime settings and DATA_DIR

```bash
DATA_DIR=/var/lib/periodic-table
```

Where the server keeps what the admin page changes (settings, API tokens as
hashes, call log). Without it, those changes are lost on restart. Never point
it inside `public/` (refused). The Docker Compose setup sets it to a named
volume.

## Analytics

Usage tracking with a self-hosted Umami instance is off by default. Both
variables turn it on (page views, MCP and chat events); rebuild after a change:

```bash
NEXT_PUBLIC_UMAMI_SCRIPT_URL=https://stats.example.com/script.js
NEXT_PUBLIC_UMAMI_WEBSITE_ID=4f1c...e9
```

See [Usage tracking](../features/usage-tracking.md). Google Analytics is still
available on its own; set it before building, since the static pages read it
during the build:

```bash
GA_TRACKING_ID=G-XXXXXXXXXX
```

## Hosting under a sub-directory

When the app is not served from the root of a domain, set the base path used to
resolve the icons and the static assets:

```bash
NEXT_PUBLIC_BASE_PATH=/my-sub-path
```

The complete list lives in the
[environment variables reference](../reference/environment-variables.md).
