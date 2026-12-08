/* src/lib/fit-scale.ts */

/**
 * Below this scale the tiles become unreadable: the table stops shrinking and
 * the page scrolls sideways instead (phones).
 */
export const MIN_SCALE = 0.5;

/**
 * Smallest scale the table is shrunk to in order to fit the window *height*.
 * Below it, a little vertical scrolling is better than tiles too small to read.
 */
export const MIN_HEIGHT_SCALE = 0.6;

export type FitInput = {
  /** Natural (untransformed) size of the table. */
  naturalWidth: number;
  naturalHeight: number;
  /** Width the table may take. */
  availableWidth: number;
  /** Height left under the table's top edge, or `undefined` to ignore the height. */
  availableHeight?: number;
};

/**
 * Scale that makes the table fit the available width, and the available height
 * too when one is given. Never enlarges the table (at most 1), never goes under
 * `MIN_HEIGHT_SCALE` for the height alone nor under `MIN_SCALE` at all.
 */
export function computeFitScale({
  naturalWidth,
  naturalHeight,
  availableWidth,
  availableHeight,
}: FitInput): number {
  if (naturalWidth <= 0 || naturalHeight <= 0) return 1;

  let scale = Math.min(1, availableWidth / naturalWidth);
  if (availableHeight !== undefined) {
    const heightScale = Math.max(MIN_HEIGHT_SCALE, availableHeight / naturalHeight);
    scale = Math.min(scale, heightScale);
  }
  return Math.max(MIN_SCALE, scale);
}
