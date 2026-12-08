# Views

The same provider dataset can be read in two ways. The view selector in the
toolbar, next to the search box, switches between them:

| View | Icon | What it shows |
| --- | --- | --- |
| **Periodic table** (default) | grid | One cell per resource, in the provider columns, with the category legend. |
| **Mindmap** | network | The provider in the centre and one box per category around it, each with its one-line subtitle and its resources listed with their icon. |

The choice is stored in `localStorage` under `periodic-table.view`. As with
the language, the first render always uses the table so that it matches the
server output, then the stored view is applied.

## What every view shares

- **Search**: the same rule everywhere (`matchesSearch` in `src/lib/views.ts`):
  case-insensitive, on the resource name or its naming prefix. The table dims
  the cells that do not match; the mindmap hides those resources and drops the
  boxes left empty. Pressing Enter with a single match opens that resource.
- **Category filter**: the legend (table) or a box header (mindmap) selects a
  category; the other boxes are dimmed and their resources are not links.
- **Resource sidebar**: clicking a resource opens `/resource/<id>` on top of
  the view, whichever view it is.
- **PNG export**: the export button rasterizes the visible view. The file is
  named `<provider>-periodic-table.png` or `<provider>-mindmap.png`.

## The mindmap

The boxes follow the legend order and are split between the left and the right
of the provider so that both sides have about the same height
(`splitBranches` in `src/lib/mindmap.ts`). Each box shows the number of
resources, or `shown/total` while a search is active. Below the `lg`
breakpoint the connectors disappear and the boxes wrap in a grid.

The connectors are bordered HTML elements rather than SVG, so html2canvas draws
them as they appear on screen. The mindmap is taller than the window: before
exporting, `download.tsx` switches its lazy images to eager loading and waits
for them (at most five seconds per image).

## Adding a view

The selector is built so that a new rendering (a list view is planned) only
needs:

1. its id appended to `VIEW_MODES` in `src/lib/views.ts`;
2. an icon and a label key in `VIEW_OPTIONS` (`src/components/view-switcher.tsx`).
   The `Record<ViewMode, ...>` type makes TypeScript ask for it;
3. a `view.<id>` key in both dictionaries (checked by `tests/views.test.mjs`);
4. a branch in `table-wrapper.tsx` that renders it. Only the visible view is
   mounted, and its root carries `id="exportable-table-container"` and a
   `data-export-name` used for the PNG file name.
