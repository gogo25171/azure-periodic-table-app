# Usage tracking

The app can report how it is used to a self-hosted [Umami](https://umami.is)
instance: page views, and a few named events for the features that run no page
of their own (the MCP server and the AI chat). It is **off by default** and
sends nothing anywhere until both variables are set.

## Enabling it

Create the website in Umami, then set its tracking script and id and rebuild:

```bash
NEXT_PUBLIC_UMAMI_SCRIPT_URL=https://stats.example.com/script.js
NEXT_PUBLIC_UMAMI_WEBSITE_ID=4f1c...e9
```

Both are inlined by `next build`, in the browser bundle and in the API routes,
so the page script and the server events are always on or off together. With
Docker, add them as `ENV` lines before `yarn build` in `docker/Dockerfile`
(see [Docker](../deployment/docker.md)).

Once Umami is configured, tracking can be paused without a rebuild: set
`USAGE_TRACKING_ENABLED=false`, or untick *Usage tracking* on the admin page
(see [Access, tokens and runtime settings](access-control.md)). The page then
stops loading the Umami script (it reads the switch from
`GET /api/settings/public`) and the server stops posting events.

Independently of Umami, the server keeps its own
[call log](access-control.md#call-log) of MCP, REST API, chat and admin calls,
shown on the admin page.

## What is recorded

| Event | Sent by | When | Data |
| --- | --- | --- | --- |
| *(page view)* | Umami script | Every page, client-side navigations included. | Umami defaults. |
| `MCP setup opened` | Browser | The **Connect an agent** dialog is opened. | - |
| `MCP connected` | Server | An agent sends `initialize` to `POST /api/mcp`. | `client`: the name the agent declares (e.g. `claude-code`). |
| `MCP lookup` | Server | A tool call succeeds. | `tool`: `search_resources` or `get_resource`. |
| `Chat question` | Server | `/api/generate` accepts a question and calls the AI. | - |
| `Chat quota reached` | Server | `/api/generate` refuses a question with 429. | - |

The MCP server is stateless, so only the `initialize` request knows which agent
is calling: an agent sends exactly one per connection, which makes
`MCP connected` a count of connections. Listing tools and failed calls (unknown
id, invalid arguments) are not recorded.

The chat events stay silent while the chat itself is off (`ENABLE_CHAT` in
`src/app/constants.ts`).

## How the server events are sent

The server posts them to `api/send` next to the tracking script (the same
endpoint the script uses), with the public host name of
`NEXT_PUBLIC_SITE_URL` so they group with the page views, and never with the
visitor address. The MCP route sends them with `after()`, once the response
has gone out; the chat route sends them in the background. A slow or failing
Umami is logged as a warning and never delays or breaks the request.

Umami drops requests whose User-Agent looks like a bot, which includes every
command-line agent, so the events carry one fixed browser-like User-Agent
(`SERVER_USER_AGENT` in `src/server/usage.ts`). Two consequences:

- all server events count as **one Umami visitor**: read the event counts, not
  the visitor numbers, for the MCP and chat events;
- if a future Umami release starts filtering that User-Agent too, set
  `DISABLE_BOT_CHECK=1` on the Umami server.

## Viewing the numbers

Everything is in the Umami dashboard of the website: **Events** lists the
event names above, and the event data breaks `MCP lookup` down by `tool` and
`MCP connected` by `client`. The app itself shows no statistics yet.

## Google Analytics

The older Google Analytics tag is still supported, independently of Umami:
set `GA_TRACKING_ID` and the gtag script is added to every page. While it is
empty, no Google script is loaded. The layout reads it when the pages render,
which is during the build for the static ones, so set it before building.

## Code map

| File | Role |
| --- | --- |
| `src/lib/analytics.ts` | Configuration, event names and `trackEvent()` for the browser. |
| `src/server/usage.ts` | Server events: Umami payload, `recordUsage()` and `recordUsageAfterResponse()`. |
| `src/app/layout.tsx` | Loads the Umami script (and the Google tag) when configured. |
| `src/app/api/mcp/route.ts` | Records `MCP connected` and `MCP lookup`. |
| `src/pages/api/generate.tsx` | Records `Chat question` and `Chat quota reached`. |
| `tests/usage.test.mjs` | Payload format and the events of both routes, with `fetch` stubbed. |
