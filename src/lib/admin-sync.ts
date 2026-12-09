/* src/lib/admin-sync.ts
 *
 * The « Synchronisation » section of the admin dashboard: per provider, the
 * release the Terraform snippets were collected from against the latest one,
 * when that happened, the snippet coverage and the runs recorded in sync.json.
 * The disk, the registry and GitHub are injected, so the route passes the real
 * ones and the tests their fixtures.
 */

import {
  auditProviders,
  providerDatasets,
  TERRAFORM_SOURCES,
  type AuditOptions,
  type AuditReport,
} from '@/lib/data-audit';
import { versionGap, type SyncFile, type SyncRun, type VersionGap } from '@/lib/provider-sync';
import type { ScheduledTaskReport } from '@/lib/scheduled-tasks';
import type { ProviderRelease } from '@/lib/terraform-registry';

export type ProviderSyncOverview = {
  provider: string;
  /** Registry address, e.g. `hashicorp/azurerm`; absent before the first collection. */
  source?: string;
  repository?: string;
  collectedVersion?: string;
  collectedAt?: string;
  ref?: string;
  commit?: string;
  latestVersion?: string;
  latestPublishedAt?: string;
  gap: VersionGap;
  /** Resources of the dataset. */
  resources: number;
  /** Terraform snippet files matching a resource id. */
  snippets: number;
  withoutSnippet: number;
  /** Terraform snippet files matching no id. */
  orphans: number;
  /** Ids whose snippet the last collection could not refresh. */
  failed: string[];
  /** Ids whose snippet is written by hand (python/manual-snippets.json). */
  manual: string[];
  deprecated: { id: string; type: string; replacement?: string }[];
  history: SyncRun[];
};

export function buildSyncOverview(input: {
  provider: string;
  ids: string[];
  /** File names of public/<provider>/code/terraform/. */
  terraformFiles: string[];
  sync?: SyncFile;
  /** Latest release of the provider, from the registry. */
  latest?: { version: string; publishedAt?: string };
  /** Registry address to use when sync.json is missing. */
  fallbackSource?: string;
}): ProviderSyncOverview {
  const section = input.sync?.terraform;
  const ids = new Set(input.ids);
  const covered = new Set(
    input.terraformFiles
      .filter((file) => file.endsWith('.tf'))
      .map((file) => file.slice(0, -'.tf'.length))
  );
  const snippets = Array.from(covered).filter((id) => ids.has(id)).length;

  return {
    provider: input.provider,
    source: section?.provider.source ?? input.fallbackSource,
    repository: section?.provider.repository,
    collectedVersion: section?.version,
    collectedAt: section?.collectedAt,
    ref: section?.ref,
    commit: section?.commit,
    latestVersion: input.latest?.version,
    latestPublishedAt: input.latest?.publishedAt,
    gap: versionGap(section?.version, input.latest?.version),
    resources: ids.size,
    snippets,
    withoutSnippet: ids.size - snippets,
    orphans: covered.size - snippets,
    // Resources removed from the dataset since the last run stay in sync.json
    // until the next one: they are left out, as in the audit.
    failed: Object.entries(section?.resources ?? {})
      .filter(([id, facts]) => facts.error && ids.has(id))
      .map(([id]) => id),
    manual: Object.entries(section?.resources ?? {})
      .filter(([id, facts]) => facts.manual && ids.has(id))
      .map(([id]) => id),
    deprecated: Object.entries(section?.resources ?? {})
      .filter(([id, facts]) => facts.deprecated && ids.has(id))
      .map(([id, facts]) => ({
        id,
        type: facts.type,
        replacement: facts.deprecated?.replacement,
      })),
    history: section?.history ?? [],
  };
}

/** What POST /api/admin/audit answers: the audit plus the freshness sections. */
export type AdminReport = AuditReport & {
  sync: ProviderSyncOverview[];
  schedules: ScheduledTaskReport[];
  github: {
    /** `owner/repo` the runs are read from. */
    repository?: string;
    /** False: no GITHUB_TOKEN, the runs are not read. */
    tokenConfigured: boolean;
  };
};

export type AdminReportInputs = Required<
  Pick<AuditOptions, 'iconExists' | 'listSnippetFiles' | 'readSync'>
> & {
  /** Latest release of a registry address, undefined when unreachable. */
  fetchRelease: (source: string) => Promise<ProviderRelease | undefined>;
  schedules: () => Promise<ScheduledTaskReport[]>;
  github: AdminReport['github'];
};

/**
 * Latest release of every Terraform provider the datasets use: the default
 * one of each dataset plus the one each sync.json names. Unreachable ones are
 * left out, so their rules and badges fall back to « unknown ».
 */
export async function latestReleases(
  inputs: Pick<AdminReportInputs, 'fetchRelease' | 'readSync'>
): Promise<Record<string, ProviderRelease>> {
  const sources = new Set(Object.values(TERRAFORM_SOURCES));
  for (const provider of Object.keys(providerDatasets)) {
    const source = inputs.readSync(provider)?.terraform?.provider.source;
    if (source) sources.add(source);
  }
  const entries = await Promise.all(
    Array.from(sources).map(async (source) => [source, await inputs.fetchRelease(source)] as const)
  );
  return Object.fromEntries(
    entries.filter((entry): entry is readonly [string, ProviderRelease] => entry[1] !== undefined)
  );
}

/** What POST /api/admin/audit answers once the password is accepted. */
export async function buildAdminReport(inputs: AdminReportInputs): Promise<AdminReport> {
  const [releases, schedules] = await Promise.all([latestReleases(inputs), inputs.schedules()]);

  const report = auditProviders({
    iconExists: inputs.iconExists,
    listSnippetFiles: inputs.listSnippetFiles,
    readSync: inputs.readSync,
    latestReleases: Object.fromEntries(
      Object.entries(releases).map(([source, release]) => [source, release.version])
    ),
  });

  const sync = Object.entries(providerDatasets).map(([provider, dataset]) => {
    const syncFile = inputs.readSync(provider);
    const source = syncFile?.terraform?.provider.source ?? TERRAFORM_SOURCES[provider];
    return buildSyncOverview({
      provider,
      ids: dataset.columns.flatMap((column) => column.items.map((item) => item.id)),
      terraformFiles: inputs.listSnippetFiles(provider, 'terraform'),
      sync: syncFile,
      latest: source ? releases[source] : undefined,
      fallbackSource: TERRAFORM_SOURCES[provider],
    });
  });

  return { ...report, sync, schedules, github: inputs.github };
}
