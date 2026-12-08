/* src/lib/catalog-notes.ts */

/**
 * Helpers for the catalog fields imported from upstream (`lifecycle`,
 * `namingSource`, `namingKey`): what the sidebar shows and where it links.
 */

/** True when the service can no longer be deployed (retired or discontinued). */
export function isRetired(lifecycle?: string): boolean {
  return /^(Retired|Discontinued)\b/i.test(lifecycle?.trim() ?? '');
}

export type LifecycleStatus = 'retired' | 'notice';

/**
 * `retired` for a service that is gone, `notice` for a planned retirement, a
 * preview or a legacy cluster type, nothing when the field is empty.
 */
export function lifecycleStatus(lifecycle?: string): LifecycleStatus | null {
  if (!lifecycle?.trim()) return null;
  return isRetired(lifecycle) ? 'retired' : 'notice';
}

export const AVM_NAMING_URL =
  'https://registry.terraform.io/modules/Azure/avm-utl-naming/azure/0.3.0';
export const CAF_ABBREVIATIONS_URL =
  'https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/ready/azure-best-practices/resource-abbreviations';

export type NamingSource = {
  /** `catalog` means the abbreviation was chosen by the catalog itself. */
  kind: 'avm' | 'caf' | 'catalog' | 'other';
  label: string;
  href?: string;
};

/** Classifies a `namingSource` value and finds the page it refers to. */
export function describeNamingSource(source?: string): NamingSource | null {
  const label = source?.trim();
  if (!label) return null;
  if (/azure verified modules/i.test(label)) {
    return { kind: 'avm', label, href: AVM_NAMING_URL };
  }
  if (/cloud adoption framework/i.test(label)) {
    return { kind: 'caf', label, href: CAF_ABBREVIATIONS_URL };
  }
  if (/^directory abbreviation$/i.test(label)) {
    return { kind: 'catalog', label };
  }
  return { kind: 'other', label };
}
