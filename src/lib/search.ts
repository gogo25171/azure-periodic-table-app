/* src/lib/search.ts */

/** The fields of a resource the search box looks into. */
export type Searchable = { name: string; slug: string };

/**
 * True when the resource matches the search text (case-insensitive, on the
 * name or the naming prefix). An empty search matches everything.
 */
export function matchesSearch(item: Searchable, text: string): boolean {
  if (text === '') return true;
  const query = text.toLowerCase();
  return (
    item.name.toLowerCase().includes(query) ||
    item.slug.toLowerCase().includes(query)
  );
}

/** True when at least one resource of the table matches the search text. */
export function hasSearchMatch(
  columns: { items: Searchable[] }[],
  text: string
): boolean {
  return columns.some((column) =>
    column.items.some((item) => matchesSearch(item, text))
  );
}
