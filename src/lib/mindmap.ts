/* src/lib/mindmap.ts
 *
 * Pure helpers behind the mindmap view: the same provider columns as the
 * periodic table, regrouped by category. No React here, so the rules are
 * tested directly (tests/mindmap.test.mjs).
 */

import type { Categories } from '@/app/constants';
import type { ColumnType, Item } from '@/app/data/azure';
import { matchesSearch } from '@/lib/views';

export type MindmapBranch = {
  category: Categories;
  /** Resources left after the search, in dataset order. */
  items: Item[];
  /** Resources of the category before the search. */
  total: number;
  /** False when another category is selected: the box is dimmed, like the table cells. */
  isActive: boolean;
};

/**
 * Groups the resources of a provider by category, in the legend order.
 *
 * - Categories the provider has no resource in are left out.
 * - The search hides the resources that do not match, and the boxes left empty.
 * - The category filter keeps every box but marks the others as inactive.
 * - A category missing from `categoryOrder` still shows up, at the end.
 */
export function buildMindmap(
  columns: ColumnType[],
  categoryOrder: readonly Categories[],
  { textSearch = '', activeCategory = null }: { textSearch?: string; activeCategory?: Categories | null } = {}
): MindmapBranch[] {
  const byCategory = new Map<Categories, Item[]>();
  for (const column of columns) {
    for (const item of column.items) {
      const list = byCategory.get(item.category);
      if (list) list.push(item);
      else byCategory.set(item.category, [item]);
    }
  }

  const order = [
    ...categoryOrder,
    ...Array.from(byCategory.keys()).filter((category) => !categoryOrder.includes(category)),
  ];

  const branches: MindmapBranch[] = [];
  for (const category of order) {
    const all = byCategory.get(category);
    if (!all || all.length === 0) continue;
    const items = all.filter((item) => matchesSearch(item, textSearch));
    if (items.length === 0) continue;
    branches.push({
      category,
      items,
      total: all.length,
      isActive: activeCategory === null || activeCategory === category,
    });
  }
  return branches;
}

/** Rough height of a box: its header plus one row per resource. */
export function branchWeight(branch: Pick<MindmapBranch, 'items'>): number {
  return 3 + branch.items.length;
}

/**
 * Splits the boxes between the left and the right of the provider, keeping the
 * legend order (the first boxes on the left) and balancing the two heights.
 */
export function splitBranches<T>(branches: T[], weight: (branch: T) => number): [T[], T[]] {
  if (branches.length <= 1) return [branches.slice(), []];

  const weights = branches.map(weight);
  const total = weights.reduce((sum, value) => sum + value, 0);

  let best = 1;
  let bestGap = Infinity;
  let left = 0;
  for (let cut = 1; cut < branches.length; cut++) {
    left += weights[cut - 1];
    const gap = Math.abs(total - 2 * left);
    if (gap < bestGap) {
      bestGap = gap;
      best = cut;
    }
  }
  return [branches.slice(0, best), branches.slice(best)];
}
