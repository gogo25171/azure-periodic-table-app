# MCP server for coding agents

The app can expose its catalog to coding agents (Claude Code, Codex, VS Code,
Cursor...) through a [Model Context Protocol](https://modelcontextprotocol.io)
server. An agent can then answer questions such as "which private DNS zone does
Azure Files use?" or "what is the naming rule of an S3 bucket?" from the same
data as the table, for every provider.

## Enabling it

The server is **off by default**. Set the variable and rebuild:

```bash
NEXT_PUBLIC_ENABLE_MCP=true
```

`NEXT_PUBLIC_ENABLE_MCP` is inlined by `next build`, in the browser bundle and
in the API route alike, so the "Connect an agent" button and the endpoint are
always on or off together. While it is off, `POST /api/mcp` answers 404.

Set `NEXT_PUBLIC_SITE_URL` to the public address of the site: the resource links
returned to agents are built from it (otherwise from the `Host` or
`X-Forwarded-Host` and `X-Forwarded-Proto` headers of the request, plus
`NEXT_PUBLIC_BASE_PATH`).

## Connecting an agent

The **Connect an agent** button of the top bar (large screens) shows a prompt to
paste into the agent, and the manual commands for this deployment:

```bash
# Claude Code
claude mcp add --transport http cloud-table https://<your-site>/api/mcp

# Codex
codex mcp add cloud-table --url https://<your-site>/api/mcp
```

In VS Code, run **MCP: Add Server**, choose **HTTP** and paste the same URL.
No account or API key is needed.

## Tools

Both tools are read-only (`readOnlyHint`) and return structured content plus
the same JSON as text.

| Tool | Input | Returns |
| --- | --- | --- |
| `search_resources` | `query` (product name, abbreviation, category, Azure or Terraform resource type), optional `provider`, `limit` (1-30, default 10) | The total number of matches and the best ones: id, name, provider, category, abbreviation and page URL. |
| `get_resource` | `id` (from `search_resources`), optional `cloud` (`Commercial`, `Government`, `China`) and `example` (`terraform`, `bicep`, `arm`) | Description, documentation and pricing links, naming rules, resource type, Terraform resource, lifecycle and, for Azure, the private endpoint subresources and DNS zones. With `example`, the code snippet. |

Ranking puts an exact match on a field (id, name, abbreviation, resource type,
category) first, then a partial field match, then queries whose every word
appears somewhere, description and provider name included.

Code examples follow the same precedence as the resource page: the file under
`public/<provider>/code/<format>/<id>.<ext>` when it exists, otherwise the
inline string of the dataset. Retired resources return their lifecycle notice
instead of code.

## Transport and limits

- Streamable HTTP, **stateless**: every `POST /api/mcp` builds a new server and
  answers in JSON (no session id, no SSE stream). `GET` and `DELETE` answer 405,
  as the specification expects from a server without sessions.
- The request body is capped at 64 KiB (413 beyond).
- A request carrying an `Origin` header must come from the site itself or from
  `NEXT_PUBLIC_SITE_URL` (403 otherwise), so pages of other sites cannot call it
  from a visitor's browser. Command-line agents send no `Origin`.

## Usage tracking

With [usage tracking](usage-tracking.md) on, the route records `MCP connected`
(with the client name) for each `initialize` and `MCP lookup` (with the tool
name) for each successful tool call, after the response has gone out; the
dialog records `MCP setup opened`. Nothing is recorded while Umami is off.

## Code map

| File | Role |
| --- | --- |
| `src/app/api/mcp/route.ts` | HTTP endpoint: feature flag, origin and size checks, transport. |
| `src/server/catalog-mcp.ts` | The MCP server and its two tools. |
| `src/server/catalog-example.ts` | Reads the code snippets. |
| `src/lib/catalog.ts` | Provider-agnostic catalog: search, lookup by id, private endpoints. |
| `src/lib/mcp-config.ts` | Feature flag and public site URL. |
| `src/components/connect-agent.tsx` | The "Connect an agent" dialog. |
| `src/server/usage.ts` | Usage events sent to Umami (optional). |

The catalog reads `providerDatasets` from `src/lib/data-audit.ts`, so a provider
added with `yarn add:provider` is searchable without touching the MCP code.

## Trying it with curl

```bash
curl -s http://localhost:3000/api/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_resources","arguments":{"query":"Azure Files"}}}'
```

The `Accept` header must list both `application/json` and `text/event-stream`,
as the Streamable HTTP transport requires.
