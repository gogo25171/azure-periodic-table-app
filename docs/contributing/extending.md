# Extending the app

Recipes for the extension points that are not about data. Each one lists the
files to touch and the test that guards it. For data, see
[Adding new resources](adding-resources.md) and
[Adding new providers](adding-providers.md).

## Adding a view

The toolbar switches between renderings of the same dataset (today the table
and the [mindmap](../features/views.md)).

1. Append the view id to `VIEW_MODES` in `src/lib/views.ts`.
2. Give it an icon and a label in `VIEW_OPTIONS` (`src/components/view-switcher.tsx`).
   The `Record` type makes TypeScript ask for it, and the `view.<id>` key in
   both dictionaries of `src/i18n/dictionaries.ts`.
3. Render it in `src/components/table-wrapper.tsx`. Its root carries
   `id="exportable-table-container"` and a `data-export-name`, so that the PNG
   export captures it and names the file. Only the visible view is mounted, so
   the id stays unique.
4. Filter its items with `matchesSearch` (`src/lib/search.ts`, re-exported by
   `src/lib/views.ts`), so that every view searches the same way.

`tests/views.test.mjs` checks that every view has a label in every language.

## Adding a standalone page

The layout always mounts `TableWrapper`, which draws the table around the
page. A route that must render without the table (like `/admin` and
`/resource/<id>/details`) has to be listed in `isStandalonePath`
(`src/lib/routes.ts`). Add a case for it to `tests/resource-catalog.test.mjs`.

Server components that show a resource read its snippets through
`readCodeSnippets` (`src/lib/resource-code.ts`), so the side panel and the
detailed page apply the same "file on disk wins over the inline string" rule.

## Adding a usage event

Usage tracking is optional and goes to a self-hosted Umami
([Usage tracking](../features/usage-tracking.md)).

1. Add the event name to `UsageEvent` in `src/lib/analytics.ts`. Names are
   what the Umami dashboard shows, so keep them short and stable.
2. From the browser, call `trackEvent(UsageEvent.x, data)`. It does nothing
   while tracking is off.
3. From a server route, call `recordUsageAfterResponse(records, context)` from
   `src/server/usage.ts`. It sends the events with `after()` once the response
   has left, and never fails the request.
4. Document the event in `docs/features/usage-tracking.md`.

`tests/usage.test.mjs` captures the posts sent to Umami, and
`tests/helpers.test.mjs` checks that event names stay unique.

## Private endpoint data (Azure)

The private endpoint card does not read `azure.ts`. It reads
`src/app/data/private-endpoint-dns.json`, a snapshot of Microsoft's
[private endpoint DNS page](https://learn.microsoft.com/en-us/azure/private-link/private-endpoint-dns),
through `getPrivateEndpoints` (`src/lib/private-endpoints.ts`). The resolver
runs on the server only, so the JSON never reaches the browser.

- **Refresh the snapshot**: `python3 refresh-private-endpoint-dns.py` from
  `python/`. The weekly `run-code-collector.yml` does it too.
- **A resource whose endpoint is created on its parent** (a blob container
  on its storage account): add it to `RELATED_TARGETS`, with the group IDs
  that apply.
- **A resource with a caveat or no DNS record of its own**: add a note to
  `GUIDANCE` (per resource id) or `TYPE_GUIDANCE` (per ARM type).
- **A type missing from Microsoft's page**: a hand-written
  `dnsConfiguration` on the item is still read as a fallback, and the card
  says so. `yarn validate:data` warns when the snapshot later covers it.

The side panel, the detailed page and the MCP server all go through the same
resolver (`src/lib/catalog.ts` wraps it for the MCP tools).
`tests/private-endpoints.test.mjs` pins the records of the resources that
had hand-written data, so a refresh cannot drop them silently.

## Editing one field of a resource from a script

`setItemField(source, id, field, value)` in `scripts/lib/edit-data-file.mjs`
rewrites one top-level string field of a resource in a data file's source, or
removes it when `value` is undefined. It refuses template literals and nested
objects rather than corrupting them. Use it for bulk fixes, such as aligning
prefixes or lengths with an official list, instead of regular expressions on
the `.ts` files. `tests/edit-data-file.test.mjs` covers it.
