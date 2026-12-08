'use client';

import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { useLanguage } from '@/i18n/LanguageContext';
import type { TranslationKey } from '@/i18n/dictionaries';
import type { ProviderSyncOverview } from '@/lib/admin-sync';
import type { VersionGap } from '@/lib/provider-sync';
import { weeklySchedule, type ScheduledTaskReport } from '@/lib/scheduled-tasks';

const LINK = 'underline underline-offset-2';

const GAP_BADGES: Record<VersionGap, { style: string; label: TranslationKey }> = {
  current: { style: 'bg-emerald-600 hover:bg-emerald-600', label: 'admin.sync.upToDate' },
  patch: { style: 'bg-sky-500 hover:bg-sky-500', label: 'admin.sync.behind.patch' },
  minor: { style: 'bg-sky-500 hover:bg-sky-500', label: 'admin.sync.behind.minor' },
  major: { style: 'bg-amber-500 hover:bg-amber-500', label: 'admin.sync.behind.major' },
  unknown: { style: 'bg-slate-500 hover:bg-slate-500', label: 'admin.sync.unknown' },
};

const RUN_STYLES: Record<string, string> = {
  success: 'bg-emerald-600 hover:bg-emerald-600',
  failure: 'bg-red-500 hover:bg-red-500',
  cancelled: 'bg-slate-500 hover:bg-slate-500',
};

function useDates() {
  const { language } = useLanguage();
  const format = (iso: string) =>
    new Intl.DateTimeFormat(language, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'UTC',
    }).format(new Date(iso)) + ' UTC';
  /** « 3 days ago », « in 2 days ». */
  const relative = (iso: string) => {
    const minutes = (new Date(iso).getTime() - Date.now()) / 60000;
    const formatter = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
    if (Math.abs(minutes) < 60) return formatter.format(Math.round(minutes), 'minute');
    if (Math.abs(minutes) < 60 * 24) return formatter.format(Math.round(minutes / 60), 'hour');
    return formatter.format(Math.round(minutes / (60 * 24)), 'day');
  };
  return { format, relative, language };
}

function Th({ children }: { children: ReactNode }) {
  return <th className="py-2 pr-4">{children}</th>;
}

function Td({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <td className={`py-2 pr-4 align-top ${className}`}>{children}</td>;
}

function IdList({ label, ids }: { label: string; ids: string[] }) {
  if (ids.length === 0) return null;
  return (
    <p>
      <span className="font-medium">
        {ids.length} {label}
      </span>
      <span className="text-muted-foreground">: {ids.join(', ')}</span>
    </p>
  );
}

/** Collected release against the latest one, coverage and recorded runs. */
export function SyncSection({ providers }: { providers: ProviderSyncOverview[] }) {
  const { t } = useLanguage();
  const { format, relative } = useDates();

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('admin.sync.title')}</CardTitle>
        <CardDescription>{t('admin.sync.description')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border">
              <Th>{t('admin.provider')}</Th>
              <Th>{t('admin.sync.collected')}</Th>
              <Th>{t('admin.sync.latest')}</Th>
              <Th>{t('admin.sync.status')}</Th>
              <Th>{t('admin.sync.lastChange')}</Th>
              <Th>{t('admin.sync.snippets')}</Th>
              <Th>{t('admin.sync.withoutSnippet')}</Th>
              <Th>{t('admin.sync.orphans')}</Th>
              <Th>{t('admin.sync.failed')}</Th>
              <Th>{t('admin.sync.manual')}</Th>
              <Th>{t('admin.sync.deprecated')}</Th>
            </tr>
          </thead>
          <tbody>
            {providers.map((provider) => {
              const badge = provider.collectedVersion
                ? GAP_BADGES[provider.gap]
                : { style: GAP_BADGES.unknown.style, label: 'admin.sync.neverCollected' as const };
              return (
                <tr key={provider.provider} className="border-b border-border/50">
                  <Td className="font-medium">
                    {provider.provider}
                    {provider.source && (
                      <div className="font-mono text-xs text-muted-foreground">
                        {provider.source}
                      </div>
                    )}
                  </Td>
                  <Td className="font-mono">
                    {provider.collectedVersion && provider.repository && provider.commit ? (
                      <a
                        className={LINK}
                        href={`${provider.repository}/tree/${provider.commit}`}
                        target="_blank"
                        rel="noreferrer"
                        title={provider.commit}
                      >
                        {provider.collectedVersion}
                      </a>
                    ) : (
                      provider.collectedVersion ?? '—'
                    )}
                  </Td>
                  <Td className="font-mono">
                    {provider.latestVersion ?? '—'}
                    {provider.latestPublishedAt && (
                      <div className="font-sans text-xs text-muted-foreground">
                        {relative(provider.latestPublishedAt)}
                      </div>
                    )}
                  </Td>
                  <Td>
                    <Badge className={`text-white ${badge.style}`}>{t(badge.label)}</Badge>
                  </Td>
                  <Td>
                    {provider.collectedAt ? (
                      <span title={format(provider.collectedAt)}>
                        {relative(provider.collectedAt)}
                      </span>
                    ) : (
                      '—'
                    )}
                  </Td>
                  <Td>
                    {provider.snippets} / {provider.resources}
                  </Td>
                  <Td>{provider.withoutSnippet}</Td>
                  <Td className={provider.orphans > 0 ? 'text-amber-500' : ''}>
                    {provider.orphans}
                  </Td>
                  <Td className={provider.failed.length > 0 ? 'text-sky-500' : ''}>
                    <span title={provider.failed.join(', ')}>{provider.failed.length}</span>
                  </Td>
                  <Td>
                    <span title={provider.manual.join(', ')}>{provider.manual.length}</span>
                  </Td>
                  <Td className={provider.deprecated.length > 0 ? 'text-amber-500' : ''}>
                    <span
                      title={provider.deprecated
                        .map((item) => `${item.id} (${item.type})`)
                        .join(', ')}
                    >
                      {provider.deprecated.length}
                    </span>
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <div className="flex flex-col gap-3">
          <p className="font-medium">{t('admin.sync.history')}</p>
          {providers.every((provider) => provider.history.length === 0) ? (
            <p className="text-sm text-muted-foreground">{t('admin.sync.noHistory')}</p>
          ) : (
            providers
              .filter((provider) => provider.history.length > 0)
              .map((provider) => (
                <details key={provider.provider} className="rounded-md border border-border p-3">
                  <summary className="cursor-pointer text-sm font-medium">
                    {provider.provider} · {provider.history.length}
                  </summary>
                  <ul className="mt-2 flex flex-col gap-2 text-sm">
                    {provider.history.map((run) => (
                      <li key={run.collectedAt} className="border-t border-border/50 pt-2">
                        <p>
                          <span className="font-medium">{format(run.collectedAt)}</span>
                          {run.version && <span className="font-mono"> · {run.version}</span>}
                        </p>
                        <IdList label={t('admin.sync.added')} ids={run.added} />
                        <IdList label={t('admin.sync.modified')} ids={run.modified} />
                        <IdList label={t('admin.sync.removed')} ids={run.removed} />
                        <IdList label={t('admin.sync.notRefreshed')} ids={run.failed} />
                      </li>
                    ))}
                  </ul>
                </details>
              ))
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/** Cron workflows: schedule, next run and, with a GitHub token, the latest runs. */
export function SchedulesSection({
  schedules,
  tokenConfigured,
}: {
  schedules: ScheduledTaskReport[];
  tokenConfigured: boolean;
}) {
  const { t } = useLanguage();
  const { format, relative, language } = useDates();

  const describe = (cron: string) => {
    const weekly = weeklySchedule(cron);
    if (!weekly) return cron;
    // 2023-01-01 was a Sunday, so day `weekday` of that month has that weekday.
    const weekday = new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' }).format(
      new Date(Date.UTC(2023, 0, 1 + weekly.weekday))
    );
    const time = `${String(weekly.hour).padStart(2, '0')}:${String(weekly.minute).padStart(2, '0')}`;
    return t('admin.schedules.weekly', { weekday, time });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('admin.schedules.title')}</CardTitle>
        {!tokenConfigured && <CardDescription>{t('admin.schedules.noToken')}</CardDescription>}
      </CardHeader>
      <CardContent className="grid gap-4 md:grid-cols-2">
        {schedules.map((schedule) => (
          <div key={schedule.file} className="flex flex-col gap-2 rounded-md border border-border p-3 text-sm">
            <p className="font-medium">
              {schedule.name}{' '}
              <span className="font-mono text-xs text-muted-foreground">{schedule.file}</span>
            </p>
            <p>
              {describe(schedule.cron)}{' '}
              <code className="font-mono text-xs text-muted-foreground">{schedule.cron}</code>
            </p>
            {schedule.nextRun && (
              <p>
                <span className="text-muted-foreground">{t('admin.schedules.nextRun')}: </span>
                {format(schedule.nextRun)} ({relative(schedule.nextRun)})
              </p>
            )}
            {schedule.recordsSync && (
              <p className="text-muted-foreground">{t('admin.schedules.recordsSync')}</p>
            )}
            {schedule.runs && (
              <div>
                <p className="text-muted-foreground">{t('admin.schedules.lastRuns')}</p>
                {schedule.runs.length === 0 ? (
                  <p>{t('admin.schedules.noRun')}</p>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {schedule.runs.map((run) => (
                      <li key={run.id}>
                        <Badge
                          className={`mr-2 text-white ${
                            RUN_STYLES[run.conclusion ?? ''] ?? 'bg-sky-500 hover:bg-sky-500'
                          }`}
                        >
                          {run.conclusion ?? run.status}
                        </Badge>
                        <a className={LINK} href={run.url} target="_blank" rel="noreferrer">
                          {format(run.createdAt)}
                        </a>
                        <span className="text-muted-foreground"> · {run.event}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {schedule.pullRequests && schedule.pullRequests.length > 0 && (
              <div>
                <p className="text-muted-foreground">{t('admin.schedules.pullRequests')}</p>
                <ul className="flex flex-col gap-1">
                  {schedule.pullRequests.map((pull) => (
                    <li key={pull.number}>
                      <a className={LINK} href={pull.url} target="_blank" rel="noreferrer">
                        #{pull.number}
                      </a>{' '}
                      {pull.title}{' '}
                      <span className="text-muted-foreground">
                        · {pull.state} · {format(pull.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
