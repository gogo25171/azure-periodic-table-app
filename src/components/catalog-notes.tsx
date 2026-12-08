'use client';

import type { Item } from '@/app/data/azure';
import { useTranslation } from '@/i18n/LanguageContext';
import { describeNamingSource, lifecycleStatus } from '@/lib/catalog-notes';
import { CopyBox } from './ui/copy-box';
import { Label } from './ui/label';

/** Retirement, preview or legacy notice, shown under the resource title. */
export function LifecycleNotice({ item }: { item: Item }) {
  const t = useTranslation();
  const status = lifecycleStatus(item.lifecycle);
  if (!status) return null;

  const tone =
    status === 'retired'
      ? 'border-red-600 bg-red-50 dark:bg-red-950/40'
      : 'border-amber-500 bg-amber-50 dark:bg-amber-950/40';

  return (
    <div role="note" className={`mt-6 rounded border-l-4 px-4 py-3 text-sm ${tone}`}>
      <p className="font-semibold">
        {t(status === 'retired' ? 'catalogNotes.retired' : 'catalogNotes.lifecycle')}
      </p>
      <p>{item.lifecycle}</p>
    </div>
  );
}

/** Where the naming prefix comes from, with a link when there is a source page. */
export function NamingSourceDetails({ item }: { item: Item }) {
  const t = useTranslation();
  const source = describeNamingSource(item.namingSource);
  if (!source) return null;

  const label =
    source.kind === 'catalog' ? t('catalogNotes.catalogAbbreviation') : source.label;

  return (
    <div className="mb-4">
      <Label>{t('catalogNotes.namingSource')}</Label>
      <p>
        {source.href ? (
          <a href={source.href} target="_blank" rel="noopener noreferrer" className="underline">
            {label}
          </a>
        ) : (
          label
        )}
      </p>
      {item.namingKey && (
        <div className="mt-2">
          <span className="text-sm text-muted-foreground">{t('catalogNotes.namingKey')}</span>
          <CopyBox text={item.namingKey} />
        </div>
      )}
    </div>
  );
}

/**
 * Shown above the snippets of a retired or discontinued service: they are kept
 * for existing deployments, but new ones are likely to fail.
 */
export function RetiredCodeNotice({ item }: { item: Item }) {
  const t = useTranslation();
  if (lifecycleStatus(item.lifecycle) !== 'retired') return null;

  return (
    <div role="note" className="mb-4 rounded border-l-4 border-red-600 bg-red-50 px-4 py-3 text-sm dark:bg-red-950/40">
      {t('catalogNotes.retiredCode')}
    </div>
  );
}
