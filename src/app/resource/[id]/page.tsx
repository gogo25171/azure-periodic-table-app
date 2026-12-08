import Sidebar from '@/components/sidebar';
import { findResource } from '@/lib/resource-catalog';
import { readCodeSnippets } from '@/lib/resource-code';
import {
  parseArmApiVersion,
  parseBicepApiVersion,
  parseTerraformUrl,
  type SnippetVersions,
} from '@/lib/snippet-versions';
import { fetchLatestProviderRelease } from '@/lib/terraform-registry';

// Next 15 passes the route params as a promise.
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  // Ids are unique across the providers: the lookup also tells the provider.
  const entry = findResource(id);
  if (!entry) {
    return null;
  }
  const { item, provider } = entry;

  // The snippet files under public/<provider>/code/ win over the inline strings.
  const code = readCodeSnippets(provider, item);
  const elementWithCodeSnippet = { ...item, ...code };

  const terraform = parseTerraformUrl(item.terraformUrl);
  const latest = terraform && (await fetchLatestProviderRelease(terraform.source));
  const versions: SnippetVersions = {
    terraform: terraform && {
      ...terraform,
      latestVersion: latest?.version,
      latestPublishedAt: latest?.publishedAt,
    },
    bicep: parseBicepApiVersion(code.bicepCode),
    arm: parseArmApiVersion(code.armCode),
  };

  return (
    <Sidebar activeElement={elementWithCodeSnippet} provider={provider} versions={versions} />
  );
}
