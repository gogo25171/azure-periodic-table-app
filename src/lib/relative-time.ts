/* src/lib/relative-time.ts
 *
 * Date helpers of the admin dashboard and the resource sheet. The dates come
 * from generated files (sync.json, changelog.json) and from the GitHub API, so
 * a missing or malformed one must render as nothing rather than throw:
 * Intl.DateTimeFormat#format raises a RangeError on an invalid date.
 */

/** Milliseconds since the epoch, or undefined when `iso` is not a readable date. */
export function parseDate(iso: string | null | undefined): number | undefined {
  if (!iso) return undefined;
  const time = new Date(iso).getTime();
  return Number.isNaN(time) ? undefined : time;
}

export type RelativeTime = { value: number; unit: 'minute' | 'hour' | 'day' };

/**
 * `iso` relative to `now`, in the largest unit below a day threshold: minutes
 * under an hour, hours under a day, days beyond. Negative in the past (the
 * convention of Intl.RelativeTimeFormat). Undefined for an unreadable date.
 */
export function relativeTime(iso: string | null | undefined, now: number): RelativeTime | undefined {
  const time = parseDate(iso);
  if (time === undefined) return undefined;
  const minutes = (time - now) / 60000;
  // `|| 0` turns the -0 of Math.round(-0.4) into 0.
  if (Math.abs(minutes) < 60) return { value: Math.round(minutes) || 0, unit: 'minute' };
  if (Math.abs(minutes) < 60 * 24) return { value: Math.round(minutes / 60) || 0, unit: 'hour' };
  return { value: Math.round(minutes / (60 * 24)) || 0, unit: 'day' };
}

/** « 3 days ago », « in 2 hours » in `language`; empty for an unreadable date. */
export function formatRelative(
  iso: string | null | undefined,
  language: string,
  now = Date.now()
): string {
  const relative = relativeTime(iso, now);
  if (!relative) return '';
  return new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(
    relative.value,
    relative.unit
  );
}

/** A UTC date (and time) in `language`; empty for an unreadable date. */
export function formatUtcDate(
  iso: string | null | undefined,
  language: string,
  withTime = false
): string {
  const time = parseDate(iso);
  if (time === undefined) return '';
  return new Intl.DateTimeFormat(language, {
    dateStyle: 'medium',
    ...(withTime ? { timeStyle: 'short' } : {}),
    timeZone: 'UTC',
  }).format(new Date(time));
}
