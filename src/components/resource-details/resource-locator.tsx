'use client';

import { useEffect, useId, useState } from 'react';
import type { Item } from '@/app/data/azure';
import type { CloudProvider } from '@/contexts/CloudProviderContext';
import { useTranslation } from '@/i18n/LanguageContext';
import type { TranslationKey } from '@/i18n/dictionaries';
import { logger } from '@/lib/logger';
import {
  PROVIDER_LINKS,
  SHARED_CONSOLE_FIELDS,
  isValidConsoleValue,
  resourceConsoleFields,
  resourceConsoleUrl,
  type ConsoleField,
  type ConsoleTarget,
} from '@/lib/provider-links';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import ExternalAnchor from './external-anchor';

/** Subscription, resource group, region and project: kept in this browser only. */
const STORAGE_KEY = 'periodic-table.console-target';

const FIELDS: Record<ConsoleField, { label: TranslationKey; placeholder?: string }> = {
  subscriptionId: {
    label: 'details.field.subscriptionId',
    placeholder: '00000000-0000-0000-0000-000000000000',
  },
  resourceGroup: { label: 'details.field.resourceGroup', placeholder: 'rg-app-prod' },
  name: { label: 'details.field.name' },
  region: { label: 'details.field.region', placeholder: 'eu-west-3' },
  project: { label: 'details.field.project', placeholder: 'my-project-123456' },
};

function readStoredTarget(): ConsoleTarget {
  try {
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}');
    const target: ConsoleTarget = {};
    for (const field of SHARED_CONSOLE_FIELDS) {
      if (typeof stored?.[field] === 'string') target[field] = stored[field];
    }
    return target;
  } catch (error) {
    logger.warn('details', 'Unable to read the stored console target', error);
    return {};
  }
}

function storeTarget(target: ConsoleTarget) {
  const shared = Object.fromEntries(
    SHARED_CONSOLE_FIELDS.filter((field) => target[field]).map((field) => [field, target[field]])
  );
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(shared));
  } catch (error) {
    logger.warn('details', 'Unable to store the console target', error);
  }
}

/**
 * Small form that builds the console link of the user's own resource (not the
 * list of every resource of the type). Nothing leaves the browser.
 */
export default function ResourceLocator({
  provider,
  item,
}: {
  provider: CloudProvider;
  item: Item;
}) {
  const t = useTranslation();
  const formId = useId();
  const fields = resourceConsoleFields(provider, item);
  const [target, setTarget] = useState<ConsoleTarget>({});

  // localStorage only exists in the browser: read it once mounted.
  useEffect(() => setTarget((current) => ({ ...readStoredTarget(), ...current })), []);

  if (fields.length === 0) return null;

  const update = (field: ConsoleField, value: string) => {
    const next = { ...target, [field]: value };
    setTarget(next);
    storeTarget(next);
  };
  const url = resourceConsoleUrl(provider, item, target);

  return (
    <div className="resource-locator mt-8 rounded-lg border border-border p-4 print:hidden">
      <h3 className="text-lg font-semibold">{t('details.locate')}</h3>
      <p className="mb-4 text-sm text-muted-foreground">
        {t('details.locateDescription', { console: PROVIDER_LINKS[provider].consoleLabel })}
      </p>
      <div className="grid gap-4 sm:grid-cols-3">
        {fields.map((field) => {
          const value = target[field] ?? '';
          const invalid = value.trim() !== '' && !isValidConsoleValue(field, value);
          return (
            <div key={field} className="space-y-1.5">
              <Label htmlFor={`${formId}-${field}`}>{t(FIELDS[field].label)}</Label>
              <Input
                id={`${formId}-${field}`}
                value={value}
                placeholder={FIELDS[field].placeholder}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={invalid}
                className={invalid ? 'border-destructive' : undefined}
                onChange={(event) => update(field, event.target.value)}
              />
            </div>
          );
        })}
      </div>
      <p className="mt-4 text-sm">
        {url ? (
          <ExternalAnchor href={url}>
            {t('details.openInConsole', { console: PROVIDER_LINKS[provider].consoleLabel })}
          </ExternalAnchor>
        ) : (
          <span className="text-muted-foreground">{t('details.locateHint')}</span>
        )}
      </p>
    </div>
  );
}
