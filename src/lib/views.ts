/* src/lib/views.ts
 *
 * What every rendering of a provider dataset shares: the list of views picked
 * in the toolbar and the search rule they all apply. No React here, so the
 * rules are tested directly (tests/views.test.mjs).
 *
 * Adding a view (the planned « list » one for instance):
 *   1. append its id to VIEW_MODES below;
 *   2. give it an icon and a label in VIEW_OPTIONS (view-switcher.tsx, the
 *      Record type makes TypeScript ask for it) and a `view.<id>` dictionary key;
 *   3. render it in table-wrapper.tsx, with `id="exportable-table-container"`
 *      on its root and a `data-export-name` for the PNG file name.
 */

import type { Item } from '@/app/data/azure';

/** The renderings of the same dataset, in toolbar order. */
export const VIEW_MODES = ['table', 'mindmap'] as const;

export type ViewMode = (typeof VIEW_MODES)[number];

export const DEFAULT_VIEW_MODE: ViewMode = 'table';

/** localStorage key of the chosen view (same namespace as the language). */
export const VIEW_MODE_STORAGE_KEY = 'periodic-table.view';

export function isViewMode(value: unknown): value is ViewMode {
  return typeof value === 'string' && (VIEW_MODES as readonly string[]).includes(value);
}

/** The search of every view: case-insensitive, on the name or the naming prefix. */
export function matchesSearch(item: Pick<Item, 'name' | 'slug'>, textSearch: string): boolean {
  const search = textSearch.toLowerCase();
  return (
    search === '' ||
    item.name.toLowerCase().includes(search) ||
    item.slug.toLowerCase().includes(search)
  );
}
