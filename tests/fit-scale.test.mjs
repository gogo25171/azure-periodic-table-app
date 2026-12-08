/* tests/fit-scale.test.mjs
 *
 * The table is shrunk with a CSS transform so that it fits the window without
 * scrolling (src/components/periodic-table.tsx). These tests pin the scale
 * rules: never enlarge, fit the width, fit the height down to a readable
 * minimum, and never go under the absolute minimum.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const { computeFitScale, MIN_SCALE, MIN_HEIGHT_SCALE } = loadTsModule(
  path.join(ROOT, 'src', 'lib', 'fit-scale.ts')
);

test('a table that already fits keeps its natural size', () => {
  assert.equal(
    computeFitScale({ naturalWidth: 1000, naturalHeight: 500, availableWidth: 1900, availableHeight: 900 }),
    1
  );
});

test('the width alone is used when no height is given', () => {
  assert.equal(
    computeFitScale({ naturalWidth: 2000, naturalHeight: 5000, availableWidth: 1500 }),
    0.75
  );
});

test('the smaller of the width and height scales wins', () => {
  assert.equal(
    computeFitScale({ naturalWidth: 2000, naturalHeight: 1000, availableWidth: 1600, availableHeight: 700 }),
    0.7
  );
  assert.equal(
    computeFitScale({ naturalWidth: 2000, naturalHeight: 1000, availableWidth: 1400, availableHeight: 900 }),
    0.7
  );
});

test('the height never shrinks the table under the readable minimum', () => {
  assert.equal(
    computeFitScale({ naturalWidth: 1000, naturalHeight: 1000, availableWidth: 1000, availableHeight: 100 }),
    MIN_HEIGHT_SCALE
  );
});

test('a narrow window still stops at the absolute minimum (phones scroll sideways)', () => {
  assert.equal(
    computeFitScale({ naturalWidth: 1600, naturalHeight: 600, availableWidth: 390 }),
    MIN_SCALE
  );
  assert.equal(
    computeFitScale({ naturalWidth: 1600, naturalHeight: 600, availableWidth: 390, availableHeight: 50 }),
    MIN_SCALE
  );
});

test('an empty table is left alone', () => {
  assert.equal(computeFitScale({ naturalWidth: 0, naturalHeight: 0, availableWidth: 800 }), 1);
});

test('the readable minimum is above the absolute one', () => {
  assert.ok(MIN_HEIGHT_SCALE >= MIN_SCALE);
});
