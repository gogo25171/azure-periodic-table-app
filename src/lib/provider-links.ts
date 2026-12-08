/* src/lib/provider-links.ts
 *
 * Links of the detailed resource page: provider-wide ones (console, shell,
 * pricing calculator, naming rules) and the direct link to one resource of the
 * user (built from a subscription, a region or a project). Pure and
 * dataset-free, so client components can import it. Product names are not
 * translated.
 */

import type { Item } from '@/app/data/azure';
import type { CloudProvider } from '@/contexts/CloudProviderContext';

export const PROVIDER_NAMES: Record<CloudProvider, string> = {
  azure: 'Azure',
  aws: 'AWS',
  google: 'Google Cloud',
  ovh: 'OVHcloud',
  scaleway: 'Scaleway',
};

export type ProviderLinks = {
  docsLabel: string;
  consoleLabel: string;
  shell?: { label: string; url: string };
  calculator: { label: string; url: string };
  /** Official naming rules of the provider, when it publishes one page for them. */
  namingRules?: { label: string; url: string };
  /** Recommended abbreviations, when the provider publishes a list. */
  abbreviations?: { label: string; url: string };
};

export const PROVIDER_LINKS: Record<CloudProvider, ProviderLinks> = {
  azure: {
    docsLabel: 'Microsoft Learn',
    consoleLabel: 'Azure Portal',
    shell: { label: 'Cloud Shell', url: 'https://shell.azure.com' },
    calculator: {
      label: 'Pricing Calculator',
      url: 'https://azure.microsoft.com/en-us/pricing/calculator/',
    },
    namingRules: {
      label: 'Naming rules and restrictions for Azure resources',
      url: 'https://learn.microsoft.com/en-us/azure/azure-resource-manager/management/resource-name-rules',
    },
    abbreviations: {
      label: 'Cloud Adoption Framework abbreviations',
      url: 'https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/ready/azure-best-practices/resource-abbreviations',
    },
  },
  aws: {
    docsLabel: 'AWS Documentation',
    consoleLabel: 'AWS Console',
    shell: { label: 'CloudShell', url: 'https://console.aws.amazon.com/cloudshell/home' },
    calculator: { label: 'AWS Pricing Calculator', url: 'https://calculator.aws/#/' },
  },
  google: {
    docsLabel: 'Google Cloud Docs',
    consoleLabel: 'Google Cloud Console',
    shell: { label: 'Cloud Shell', url: 'https://shell.cloud.google.com/' },
    calculator: {
      label: 'Google Cloud Pricing Calculator',
      url: 'https://cloud.google.com/products/calculator',
    },
  },
  ovh: {
    docsLabel: 'OVHcloud Docs',
    consoleLabel: 'OVHcloud Manager',
    calculator: {
      label: 'OVHcloud Pricing',
      url: 'https://www.ovhcloud.com/en/public-cloud/prices/',
    },
  },
  scaleway: {
    docsLabel: 'Scaleway Docs',
    consoleLabel: 'Scaleway Console',
    calculator: { label: 'Scaleway Pricing', url: 'https://www.scaleway.com/en/pricing/' },
  },
};

/** AVM naming utility, the source of most Azure abbreviations (`namingSource`). */
export const AVM_NAMING_URL = 'https://registry.terraform.io/modules/Azure/avm-utl-naming/azure/0.3.0';

/**
 * Azure resource type (`Microsoft.Storage/storageAccounts`). Only Azure items
 * hold an ARM namespace in `resource`: the other providers keep the Terraform
 * type there.
 */
export function azureResourceType(provider: CloudProvider, item: Item): string | undefined {
  if (provider !== 'azure' || !item.resource || !item.entity) return undefined;
  return `${item.resource}/${item.entity}`;
}

/** Bicep / ARM template reference of an Azure resource type. */
export function azureTemplateReferenceUrl(
  provider: CloudProvider,
  item: Item,
  language: 'bicep' | 'arm-template'
): string | undefined {
  const type = azureResourceType(provider, item);
  if (!type) return undefined;
  return `https://learn.microsoft.com/en-us/azure/templates/${type}?pivots=deployment-language-${language}`;
}

/* ------------------------------------------------------------------------- */
/* Direct link to one resource of the user                                    */
/* ------------------------------------------------------------------------- */

export type ConsoleField = 'subscriptionId' | 'resourceGroup' | 'name' | 'region' | 'project';
export type ConsoleTarget = Partial<Record<ConsoleField, string>>;

/** Fields shared by every resource of a provider, worth remembering in the browser. */
export const SHARED_CONSOLE_FIELDS: ConsoleField[] = [
  'subscriptionId',
  'resourceGroup',
  'region',
  'project',
];

/** Azure namespaces whose resources do not live in a resource group. */
const AZURE_NON_RG_NAMESPACES = ['microsoft.management', 'microsoft.subscription', 'microsoft.authorization'];

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AWS_REGION = /^[a-z]{2}(-[a-z]+)+-\d+$/;
const GCP_PROJECT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
// A name segment of an Azure resource id: anything but the URL delimiters.
const AZURE_NAME = /^[^/?#\s][^/?#]*$/;

function isAzureResourceGroup(item: Item): boolean {
  return (
    item.resource?.toLowerCase() === 'microsoft.resources' &&
    item.entity?.toLowerCase() === 'resourcegroups'
  );
}

function consoleHost(item: Item): string | undefined {
  try {
    return item.portalUrl ? new URL(item.portalUrl).hostname : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Fields the user fills to reach their own resource, in display order; empty
 * when no direct link can be built (nested Azure types need their parent's
 * name, OVHcloud and Scaleway consoles carry no project in the URL).
 */
export function resourceConsoleFields(provider: CloudProvider, item: Item): ConsoleField[] {
  if (provider === 'azure') {
    if (isAzureResourceGroup(item)) return ['subscriptionId', 'name'];
    if (!item.resource || !item.entity || item.entity.includes('/')) return [];
    if (AZURE_NON_RG_NAMESPACES.includes(item.resource.toLowerCase())) return [];
    return ['subscriptionId', 'resourceGroup', 'name'];
  }
  if (provider === 'aws' && consoleHost(item) === 'console.aws.amazon.com') return ['region'];
  if (provider === 'google' && consoleHost(item) === 'console.cloud.google.com') return ['project'];
  return [];
}

/** Whether a value is acceptable for a field (the form flags the others). */
export function isValidConsoleValue(field: ConsoleField, value: string | undefined): boolean {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) return false;
  switch (field) {
    case 'subscriptionId':
      return GUID.test(trimmed);
    case 'region':
      return AWS_REGION.test(trimmed);
    case 'project':
      return GCP_PROJECT.test(trimmed);
    default:
      return AZURE_NAME.test(trimmed);
  }
}

/**
 * Console URL of the user's own resource, or undefined while a field is
 * missing or invalid.
 * - Azure: the portal page of the resource id
 *   (`#@/resource/subscriptions/<sub>/resourceGroups/<rg>/providers/<type>/<name>/overview`);
 * - AWS: the service console in the chosen region (`?region=`);
 * - Google Cloud: the product console in the chosen project (`?project=`).
 */
export function resourceConsoleUrl(
  provider: CloudProvider,
  item: Item,
  target: ConsoleTarget
): string | undefined {
  const fields = resourceConsoleFields(provider, item);
  if (fields.length === 0) return undefined;
  if (!fields.every((field) => isValidConsoleValue(field, target[field]))) return undefined;
  const value = (field: ConsoleField) => encodeURIComponent(target[field]!.trim());

  if (provider === 'azure') {
    const subscription = `subscriptions/${value('subscriptionId')}`;
    const path = isAzureResourceGroup(item)
      ? `${subscription}/resourceGroups/${value('name')}`
      : `${subscription}/resourceGroups/${value('resourceGroup')}/providers/${item.resource}/${item.entity}/${value('name')}`;
    return `https://portal.azure.com/#@/resource/${path}/overview`;
  }

  const url = new URL(item.portalUrl!);
  if (provider === 'aws') url.searchParams.set('region', target.region!.trim());
  if (provider === 'google') url.searchParams.set('project', target.project!.trim());
  return url.toString();
}
