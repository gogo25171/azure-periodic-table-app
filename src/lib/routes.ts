/* src/lib/routes.ts
 *
 * Paths of the resource pages, shared by the client (sidebar, table wrapper)
 * and the server (metadata, sitemap). No dataset import here: the client
 * bundles that use it stay small.
 */

/** Side panel of a resource, drawn over the table. */
export function resourcePath(id: string): string {
  return `/resource/${encodeURIComponent(id)}`;
}

/** Detailed, printable page of a resource. */
export function resourceDetailsPath(id: string): string {
  return `${resourcePath(id)}/details`;
}

/**
 * Routes that render without the table around them. The layout always mounts
 * TableWrapper, which renders only its children for these paths.
 */
export function isStandalonePath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return pathname.startsWith('/admin') || /^\/resource\/[^/]+\/details\/?$/.test(pathname);
}

/**
 * Absolute URL of a path of the site, from NEXT_PUBLIC_SITE_URL. The site URL
 * may carry a base path (https://example.com/periodic-table), kept here.
 */
export function absoluteUrl(path: string, siteUrl: string): string {
  return siteUrl.replace(/\/*$/, '/') + path.replace(/^\/+/, '');
}
