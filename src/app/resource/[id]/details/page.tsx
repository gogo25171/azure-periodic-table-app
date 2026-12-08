/* src/app/resource/[id]/details/page.tsx
 *
 * Detailed, printable page of one resource, pre-generated at build time for
 * every provider. Unlike /resource/[id] (the side panel drawn over the table),
 * it is a standalone route: TableWrapper renders it without the table
 * (isStandalonePath in src/lib/routes.ts).
 */

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import ResourceDetails from '@/components/resource-details/resource-details';
import { siteConfig } from '@/config';
import { PROVIDER_NAMES } from '@/lib/provider-links';
import { allResources, findResource } from '@/lib/resource-catalog';
import { getPrivateEndpoints } from '@/lib/private-endpoints';
import { readCodeSnippets } from '@/lib/resource-code';
import { absoluteUrl, resourceDetailsPath } from '@/lib/routes';
import {
  parseArmApiVersion,
  parseBicepApiVersion,
  parseTerraformUrl,
  type SnippetVersions,
} from '@/lib/snippet-versions';

type RouteProps = { params: Promise<{ id: string }> };

// Only the ids of the datasets exist: any other id is a 404, not a render.
export const dynamicParams = false;

export function generateStaticParams() {
  return allResources().map(({ item }) => ({ id: item.id }));
}

export async function generateMetadata({ params }: RouteProps): Promise<Metadata> {
  const { id } = await params;
  const entry = findResource(id);
  if (!entry) notFound();
  const { item, provider } = entry;

  const title = `${item.name} | The ${PROVIDER_NAMES[provider]} Periodic Table`;
  const description = [item.lifecycle, item.description].filter(Boolean).join(' ');
  const url = absoluteUrl(resourceDetailsPath(id), siteConfig.url);

  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, type: 'article' },
    twitter: { card: 'summary', title, description },
  };
}

export default async function Page({ params }: RouteProps) {
  const { id } = await params;
  const entry = findResource(id);
  if (!entry) notFound();
  const { item, provider } = entry;

  // Same snippet override as the side panel; read once, at build time.
  const code = readCodeSnippets(provider, item);
  const versions: SnippetVersions = {
    terraform: parseTerraformUrl(item.terraformUrl),
    bicep: parseBicepApiVersion(code.bicepCode),
    arm: parseArmApiVersion(code.armCode),
  };

  // Resolved here so the DNS snapshot stays on the server.
  const privateEndpoints = provider === 'azure' ? getPrivateEndpoints(item) : undefined;

  return (
    <ResourceDetails
      item={{ ...item, ...code }}
      provider={provider}
      versions={versions}
      privateEndpoints={privateEndpoints}
      pageUrl={absoluteUrl(resourceDetailsPath(id), siteConfig.url)}
    />
  );
}
