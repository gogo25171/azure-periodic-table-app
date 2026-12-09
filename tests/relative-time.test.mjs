/* tests/relative-time.test.mjs
 *
 * The date helpers of the admin dashboard and the resource sheet. The dates
 * come from generated files and from GitHub, so an unreadable one must render
 * as nothing instead of throwing the RangeError of Intl.DateTimeFormat.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const { parseDate, relativeTime, formatRelative, formatUtcDate } = loadTsModule(
  path.join(ROOT, 'src', 'lib', 'relative-time.ts')
);

const NOW = Date.parse('2026-12-09T12:00:00Z');

test('parseDate reads ISO dates and rejects the rest', () => {
  assert.equal(parseDate('2026-12-09T12:00:00Z'), NOW);
  assert.equal(parseDate('2026-12-03'), Date.parse('2026-12-03'));
  assert.equal(parseDate(''), undefined);
  assert.equal(parseDate(null), undefined);
  assert.equal(parseDate(undefined), undefined);
  assert.equal(parseDate('not a date'), undefined);
});

test('relativeTime picks minutes, hours or days', () => {
  assert.deepEqual(relativeTime('2026-12-09T11:30:00Z', NOW), { value: -30, unit: 'minute' });
  assert.deepEqual(relativeTime('2026-12-09T12:00:00Z', NOW), { value: 0, unit: 'minute' });
  assert.deepEqual(relativeTime('2026-12-09T09:00:00Z', NOW), { value: -3, unit: 'hour' });
  assert.deepEqual(relativeTime('2026-12-06T12:00:00Z', NOW), { value: -3, unit: 'day' });
  assert.deepEqual(relativeTime('2026-12-13T00:00:00Z', NOW), { value: 4, unit: 'day' });
  assert.deepEqual(relativeTime('2026-12-09T14:00:00Z', NOW), { value: 2, unit: 'hour' });
});

test('relativeTime switches unit at one hour and one day', () => {
  assert.equal(relativeTime('2026-12-09T11:00:30Z', NOW).unit, 'minute');
  assert.equal(relativeTime('2026-12-09T11:00:00Z', NOW).unit, 'hour');
  assert.equal(relativeTime('2026-12-08T12:00:30Z', NOW).unit, 'hour');
  assert.deepEqual(relativeTime('2026-12-08T12:00:00Z', NOW), { value: -1, unit: 'day' });
});

test('relativeTime never answers a negative zero', () => {
  // 20 seconds ago rounds to 0 minutes: -0 would print « 0 minutes ago ».
  const value = relativeTime('2026-12-09T11:59:40Z', NOW).value;
  assert.ok(Object.is(value, 0));
});

test('relativeTime is undefined for an unreadable date', () => {
  assert.equal(relativeTime('', NOW), undefined);
  assert.equal(relativeTime('garbage', NOW), undefined);
});

test('formatRelative speaks the language of the interface', () => {
  assert.equal(formatRelative('2026-12-06T12:00:00Z', 'en', NOW), '3 days ago');
  assert.equal(formatRelative('2026-12-10T12:00:00Z', 'en', NOW), 'tomorrow');
  assert.equal(formatRelative('2026-12-06T12:00:00Z', 'fr', NOW), 'il y a 3 jours');
  assert.equal(formatRelative('', 'en', NOW), '');
});

test('formatUtcDate formats in UTC, with the time on demand', () => {
  // 23:30 UTC stays on the 8th whatever the time zone of the server.
  assert.equal(formatUtcDate('2026-12-08T23:30:00Z', 'en'), 'Dec 8, 2026');
  assert.match(formatUtcDate('2026-12-08T23:30:00Z', 'en', true), /^Dec 8, 2026.*11:30\sPM$/);
  assert.match(formatUtcDate('2026-12-08T23:30:00Z', 'fr'), /^8 déc\.? 2026$/);
});

test('formatUtcDate does not throw on what GitHub may omit', () => {
  assert.equal(formatUtcDate('', 'en'), '');
  assert.equal(formatUtcDate(undefined, 'en', true), '');
  assert.equal(formatUtcDate('soon', 'fr'), '');
});
