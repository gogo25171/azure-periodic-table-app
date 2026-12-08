'use client';

import type { ReactNode } from 'react';
import { Badge } from './ui/badge';
import { useLanguage } from '@/i18n/LanguageContext';
import type { TranslationKey } from '@/i18n/dictionaries';
import type { ChangeKind, ResourceCompatibility } from '@/lib/provider-sync';

const LINK = 'underline underline-offset-2 hover:text-foreground';

/** Kinds worth a badge; bug fixes and notes are listed without one. */
const KIND_BADGES: Partial<Record<ChangeKind, { style: string; label: TranslationKey }>> = {
  breaking: { style: 'bg-red-500 hover:bg-red-500', label: 'compat.kind.breaking' },
  removal: { style: 'bg-red-500 hover:bg-red-500', label: 'compat.kind.removal' },
  deprecation: { style: 'bg-amber-500 hover:bg-amber-500', label: 'compat.kind.deprecation' },
  feature: { style: 'bg-emerald-600 hover:bg-emerald-600', label: 'compat.kind.feature' },
  enhancement: { style: 'bg-sky-500 hover:bg-sky-500', label: 'compat.kind.enhancement' },
};

/** Failure statuses written by python/collector_common.py (`classify`). */
const ERROR_REASONS: Partial<Record<string, TranslationKey>> = {
  'not-found': 'compat.error.notFound',
  'no-example': 'compat.error.noExample',
};

/** Renders the `code` spans of a CHANGELOG line. */
function withCode(text: string): ReactNode[] {
  return text.split('`').map((part, index) =>
    index % 2 === 1 ? (
      <code key={index} className="font-mono text-xs">
        {part}
      </code>
    ) : (
      part
    )
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

/**
 * « Compatibility » box of the Terraform tab: the release the snippet was read
 * from, when the resource appeared, whether it is deprecated, and its own
 * CHANGELOG entries. Fed by the collectors (sync.json, changelog.json); shows
 * only what they recorded.
 */
export function ResourceCompatibilityBox({ info }: { info: ResourceCompatibility }) {
  const { t, language } = useLanguage();
  const date = (iso: string) =>
    new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(iso)
    );
  const provider = info.source.split('/')[1] ?? info.source;
  const errorReason = info.error ? ERROR_REASONS[info.error] : undefined;

  return (
    <div className="mb-4 rounded-md border border-border p-3 text-sm">
      <p className="mb-2 font-semibold">{t('compat.title')}</p>

      {info.deprecated && (
        <div className="mb-3 rounded-md border border-red-500/50 bg-red-500/10 p-2">
          <Badge className="mb-1 bg-red-500 text-white hover:bg-red-500">
            {t('compat.deprecated')}
          </Badge>
          <p>{withCode(info.deprecated.text)}</p>
          {info.deprecated.replacement && (
            <p className="mt-1">
              {t('compat.replacement')}{' '}
              <code className="font-mono">{info.deprecated.replacement}</code>
            </p>
          )}
        </div>
      )}

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {info.checkedIn && (
          <Row label={t('compat.basedOn')}>
            <span className="font-mono">
              {provider} {info.checkedIn}
            </span>
            {info.checkedAt && (
              <span className="text-muted-foreground">
                {' · '}
                {t('compat.collectedOn', { date: date(info.checkedAt) })}
              </span>
            )}
          </Row>
        )}
        {info.changedIn && (
          <Row label={t('compat.lastChange')}>
            <span className="font-mono">{info.changedIn}</span>
            {info.changedAt && (
              <span className="text-muted-foreground"> · {date(info.changedAt)}</span>
            )}
          </Row>
        )}
        {(info.since || info.firstSeen) && (
          <Row label={t('compat.minimum')}>
            <span className="font-mono">
              {provider} {info.since ? `>= ${info.since}` : info.firstSeen}
            </span>
            {!info.since && (
              <span className="text-muted-foreground"> · {t('compat.orEarlier')}</span>
            )}
          </Row>
        )}
      </dl>

      {info.manual && <p className="mt-2 text-muted-foreground">{t('compat.manual')}</p>}

      {info.error && (
        <p className="mt-2 text-amber-600 dark:text-amber-400">
          {t('compat.notRefreshed', { reason: errorReason ? t(errorReason) : info.error })}
          {info.checkedIn && ` ${t('compat.olderRelease')}`}
        </p>
      )}

      {info.changes.length > 0 && (
        <div className="mt-3">
          <p className="mb-1 text-muted-foreground">
            {t('compat.recentChanges', { count: info.totalChanges })}
          </p>
          <ul className="flex flex-col gap-1">
            {info.changes.map((change) => {
              const badge = KIND_BADGES[change.kind];
              return (
                <li key={`${change.version}-${change.text}`} className="break-words">
                  <span className="font-mono">{change.version}</span>
                  {change.date && (
                    <span className="text-muted-foreground"> · {date(change.date)}</span>
                  )}{' '}
                  {badge && (
                    <Badge className={`mr-1 text-white ${badge.style}`}>{t(badge.label)}</Badge>
                  )}
                  {withCode(change.text)}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {info.changelogUrl && (
        <p className="mt-2">
          <a className={LINK} href={info.changelogUrl} target="_blank" rel="noreferrer">
            {t('compat.fullChangelog')}
          </a>
        </p>
      )}
    </div>
  );
}
