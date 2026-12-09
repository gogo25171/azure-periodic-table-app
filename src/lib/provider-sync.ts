/* src/lib/provider-sync.ts
 *
 * Shapes of the files the snippet collectors write next to the snippets, and
 * the pure helpers that read them:
 *
 *   public/<provider>/code/sync.json       release collected, per resource facts,
 *                                          history of the runs that changed something
 *   public/<provider>/code/changelog.json  per resource history read from the
 *                                          provider CHANGELOG files
 *
 * Written by python/collector_common.py (`update_sync`) and
 * python/terraform-collector.py. Nothing here touches the disk or the network,
 * so the audit, the admin route, the resource route and the tests share it.
 */

/** Version of the sync.json layout this code understands. */
export const SYNC_SCHEMA = 1;

export type DeprecationNotice = {
  /** The notice of the documentation page, Markdown removed. */
  text: string;
  /** Resource type named as the replacement, e.g. `azurerm_linux_web_app`. */
  replacement?: string;
};

export type SyncResource = {
  /** Resource type, e.g. `azurerm_storage_account`. */
  type: string;
  /** Release the documentation link is pinned to, when it is not `/latest/`. */
  pinned?: string;
  /** Written by hand (python/manual-snippets.json): the collector never overwrites it. */
  manual?: boolean;
  /** Why the snippet could not be refreshed at the last run (`not-found`, `no-example`). */
  error?: string;
  /** Release and date of the run that last changed the snippet. */
  changedIn?: string;
  changedAt?: string;
  /** Last release the snippet was read from, kept when the last run failed. */
  lastCheckedIn?: string;
  lastCheckedAt?: string;
  deprecated?: DeprecationNotice;
};

export type SyncRun = {
  collectedAt: string;
  version?: string;
  commit?: string;
  added: string[];
  modified: string[];
  removed: string[];
  failed: string[];
};

export type SyncSection = {
  provider: {
    /** Registry address, e.g. `hashicorp/azurerm`. */
    source: string;
    namespace: string;
    name: string;
    repository: string;
  };
  collectedAt: string;
  /** Provider release the snippets were read from (absent: default branch). */
  version?: string;
  publishedAt?: string;
  /** Git tag and commit of the documentation that was read. */
  ref?: string;
  commit?: string;
  changelog?: { files: string[]; resources: number } | null;
  summary: {
    resources: number;
    failed: number;
  };
  resources: Record<string, SyncResource>;
  /** Newest first, only the runs that changed something. */
  history: SyncRun[];
};

export type SyncFile = {
  schema: number;
  terraform?: SyncSection;
};

export type ChangeKind =
  | 'breaking'
  | 'deprecation'
  | 'removal'
  | 'feature'
  | 'enhancement'
  | 'bugfix'
  | 'note'
  | 'docs'
  | 'other';

export type ResourceChange = {
  version: string;
  /** `YYYY-MM-DD`, null when the CHANGELOG heading has no readable date. */
  date: string | null;
  kind: ChangeKind;
  text: string;
};

export type ResourceChangelog = {
  /** Release of the `New Resource` entry, absent when it predates the CHANGELOG. */
  since?: string;
  /** Oldest release mentioning the resource. */
  firstSeen: string;
  /** Every entry found, while `changes` only keeps the newest ones. */
  total: number;
  changes: ResourceChange[];
};

export type ChangelogFile = {
  source: string;
  ref: string;
  files: string[];
  /** Keyed by resource type. */
  resources: Record<string, ResourceChangelog>;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Returns the parsed file when it is a sync.json this code understands. */
export function asSyncFile(value: unknown): SyncFile | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const file = value as SyncFile;
  if (file.schema !== SYNC_SCHEMA) return undefined;
  const section: unknown = file.terraform;
  if (section !== undefined) {
    if (!isObject(section) || !isObject(section.resources)) return undefined;
    const provider = section.provider as { source?: unknown } | undefined;
    if (typeof provider?.source !== 'string' || !Array.isArray(section.history)) return undefined;
  }
  return file;
}

export function asChangelogFile(value: unknown): ChangelogFile | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const file = value as ChangelogFile;
  return isObject(file.resources) && Array.isArray(file.files) ? file : undefined;
}

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)/;

function parts(version: string): [number, number, number] | undefined {
  const match = version.match(VERSION);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
}

/** Negative when `a` is older than `b`, 0 when equal, positive when newer. */
export function compareVersions(a: string, b: string): number {
  const left = parts(a) ?? [0, 0, 0];
  const right = parts(b) ?? [0, 0, 0];
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

export type VersionGap = 'current' | 'patch' | 'minor' | 'major' | 'unknown';

/** How far the collected release is behind the latest published one. */
export function versionGap(collected: string | undefined, latest: string | undefined): VersionGap {
  const left = collected ? parts(collected) : undefined;
  const right = latest ? parts(latest) : undefined;
  if (!left || !right) return 'unknown';
  if (compareVersions(collected!, latest!) >= 0) return 'current';
  if (left[0] !== right[0]) return 'major';
  if (left[1] !== right[1]) return 'minor';
  return 'patch';
}

/** What a resource sheet can tell about the snippet and the resource. */
export type ResourceCompatibility = {
  /** Registry address of the provider, e.g. `hashicorp/azurerm`. */
  source: string;
  /** Release the snippet was read from, and when. */
  checkedIn?: string;
  checkedAt?: string;
  /** Release and date of the run that last changed the snippet. */
  changedIn?: string;
  changedAt?: string;
  /** Set when the last collection could not refresh the snippet. */
  error?: string;
  pinned?: string;
  /** The snippet is written by hand, not read from a release. */
  manual?: boolean;
  /** Release that introduced the resource. */
  since?: string;
  /** Oldest release of the CHANGELOG mentioning the resource, when `since` is unknown. */
  firstSeen?: string;
  deprecated?: DeprecationNotice;
  /** Newest first. */
  changes: ResourceChange[];
  totalChanges: number;
  /** CHANGELOG files at the collected release. */
  changelogUrl?: string;
};

/**
 * Facts of one resource, merged from sync.json and changelog.json. Undefined
 * when the collector never saw the resource, so the sheet shows nothing.
 */
export function resourceCompatibility(
  sync: SyncFile | undefined,
  changelog: ChangelogFile | undefined,
  id: string,
  maxChanges = 5
): ResourceCompatibility | undefined {
  const section = sync?.terraform;
  const resource = section?.resources[id];
  if (!section || !resource) return undefined;

  const history = changelog?.resources[resource.type];
  let checkedIn: string | undefined;
  let checkedAt: string | undefined;
  if (resource.error) {
    checkedIn = resource.lastCheckedIn;
    checkedAt = resource.lastCheckedAt;
  } else if (!resource.manual) {
    // A hand-written snippet is not read from any release: no release to show.
    checkedIn = resource.pinned ?? section.version;
    checkedAt = checkedIn ? section.collectedAt : undefined;
  }

  return {
    source: section.provider.source,
    checkedIn,
    checkedAt,
    changedIn: resource.changedIn,
    changedAt: resource.changedAt,
    error: resource.error,
    pinned: resource.pinned,
    manual: resource.manual,
    since: history?.since,
    firstSeen: history?.since ? undefined : history?.firstSeen,
    deprecated: resource.deprecated,
    changes: history?.changes.slice(0, maxChanges) ?? [],
    totalChanges: history?.total ?? 0,
    changelogUrl: changelog?.files[0] ?? section.changelog?.files[0],
  };
}

/**
 * Parts of a CHANGELOG line or a deprecation notice, alternating plain text
 * and `code` spans. An unmatched backtick stays in the text.
 */
export function codeSpans(text: string): { text: string; code: boolean }[] {
  const parts = text.split('`');
  const spans = parts.map((part, index) => ({ text: part, code: index % 2 === 1 }));
  if (parts.length % 2 === 0) {
    // Odd number of backticks: the last one opens nothing.
    const last = spans.pop()!;
    spans.push({ text: `\`${last.text}`, code: false });
  }
  return spans.filter((span) => span.text !== '');
}
