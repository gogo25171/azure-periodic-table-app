/* src/app/sitemap.ts
 *
 * Served at /sitemap.xml: the table and the detailed page of every resource.
 * The side panels (/resource/<id>) are left out, the detailed page being the
 * canonical page of a resource.
 */

import type { MetadataRoute } from 'next';
import { siteConfig } from '@/config';
import { allResources } from '@/lib/resource-catalog';
import { absoluteUrl, resourceDetailsPath } from '@/lib/routes';

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: absoluteUrl('/', siteConfig.url), changeFrequency: 'weekly', priority: 1 },
    ...allResources().map(({ item }) => ({
      url: absoluteUrl(resourceDetailsPath(item.id), siteConfig.url),
      changeFrequency: 'monthly' as const,
      priority: 0.6,
    })),
  ];
}
