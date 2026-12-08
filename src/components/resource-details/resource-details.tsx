'use client';

import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowLeft, Printer } from 'lucide-react';

import type { Item } from '@/app/data/azure';
import type { CloudProvider } from '@/contexts/CloudProviderContext';
import { useCloudProvider } from '@/contexts/CloudProviderContext';
import { useTranslation } from '@/i18n/LanguageContext';
import type { TranslationKey } from '@/i18n/dictionaries';
import { prefix } from '@/prefix';
import {
  AVM_NAMING_URL,
  PROVIDER_LINKS,
  PROVIDER_NAMES,
  azureResourceType,
  azureTemplateReferenceUrl,
} from '@/lib/provider-links';
import { resourcePath } from '@/lib/routes';
import type { ApiVersionInfo, SnippetVersions } from '@/lib/snippet-versions';
import type { PrivateEndpointInfo } from '@/lib/private-endpoint-types';
import { cn } from '@/lib/utils';
import CodeSnippet from '../code-snippet';
import LanguageSelector from '../language-selector';
import { categoryData } from '../periodic-table';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { CopyBox } from '../ui/copy-box';
import DetailsOutline, { type OutlineSection } from './details-outline';
import ExternalAnchor from './external-anchor';
import ResourceLocator from './resource-locator';

type DnsCloud = 'commercial' | 'government' | 'china';

const DNS_CLOUDS: { key: DnsCloud; label: TranslationKey }[] = [
  { key: 'commercial', label: 'sidebar.commercial' },
  { key: 'government', label: 'sidebar.government' },
  { key: 'china', label: 'sidebar.china' },
];

function Fact({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cn('min-w-0', wide && 'sm:col-span-2')}>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1 [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="details-section scroll-mt-6">
      <h2 className="mb-4 border-b border-border pb-2 text-2xl font-semibold tracking-tight">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function ResourceDetails({
  item,
  provider,
  versions,
  privateEndpoints,
  pageUrl,
}: {
  item: Item;
  provider: CloudProvider;
  versions: SnippetVersions;
  /** Resolved on the server by `getPrivateEndpoints`, Azure only. */
  privateEndpoints?: PrivateEndpointInfo;
  pageUrl: string;
}) {
  const t = useTranslation();
  const { setProvider } = useCloudProvider();
  const links = PROVIDER_LINKS[provider];
  const providerName = PROVIDER_NAMES[provider];
  const armType = azureResourceType(provider, item);
  const categoryColor = categoryData.find((category) => category.name === item.category)?.color;

  const apiFacts = (info?: ApiVersionInfo): [string, string][] =>
    info ? [[t('versions.apiVersion'), info.apiVersion]] : [];
  const examples = [
    {
      id: 'code-terraform',
      name: 'Terraform',
      language: 'hcl',
      code: item.terraformCode,
      docs: item.terraformUrl,
      facts: (versions.terraform
        ? [
            [t('versions.provider'), versions.terraform.source],
            [t('versions.resourceType'), versions.terraform.resourceType],
          ]
        : []) as [string, string][],
      preview: false,
    },
    {
      id: 'code-bicep',
      name: 'Bicep',
      language: 'bicep',
      code: item.bicepCode,
      docs: azureTemplateReferenceUrl(provider, item, 'bicep'),
      facts: apiFacts(versions.bicep),
      preview: Boolean(versions.bicep?.preview),
    },
    {
      id: 'code-arm',
      name: 'ARM template',
      language: 'json',
      code: item.armCode,
      docs: azureTemplateReferenceUrl(provider, item, 'arm-template'),
      facts: apiFacts(versions.arm),
      preview: Boolean(versions.arm?.preview),
    },
  ].filter((example) => example.code?.trim());

  const dnsClouds = DNS_CLOUDS.filter(
    ({ key }) => (privateEndpoints?.clouds[key]?.length ?? 0) > 0
  );

  const sections: OutlineSection[] = [
    { id: 'overview', label: t('details.overview') },
    { id: 'naming', label: t('details.naming') },
    { id: 'code', label: t('details.code') },
    ...examples.map(({ id, name }) => ({ id, label: name, level: 2 as const })),
    ...(dnsClouds.length ? [{ id: 'private-endpoints', label: t('details.privateEndpoints') }] : []),
    { id: 'links', label: t('details.links') },
  ];

  return (
    <div className="resource-details min-h-screen w-full bg-background text-foreground">
      <div className="details-toolbar mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-4 sm:px-8 print:hidden">
        <Button asChild variant="outline">
          <Link href={resourcePath(item.id)} onClick={() => setProvider(provider)}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            {t('details.backToTable', { provider: providerName })}
          </Link>
        </Button>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" onClick={() => window.print()}>
            <Printer className="mr-2 h-4 w-4" />
            {t('details.print')}
          </Button>
          <LanguageSelector />
        </div>
      </div>

      <div className="mx-auto grid max-w-6xl gap-x-12 px-4 pb-24 sm:px-8 md:grid-cols-[minmax(0,1fr)_12rem]">
        <aside className="hidden md:col-start-2 md:row-start-1 md:block print:hidden">
          <DetailsOutline sections={sections} className="sticky top-8" />
        </aside>

        <article className="min-w-0 space-y-12 md:col-start-1 md:row-start-1">
          <header id="overview" className="details-section scroll-mt-6 space-y-4">
            <p className="text-sm text-muted-foreground">
              {t('details.kicker', { provider: providerName })}
            </p>
            <div className="flex items-center gap-4">
              <Image
                width={56}
                height={56}
                alt=""
                src={`${prefix}${item.icon || '/default-icon.svg'}`}
                onError={(event) => {
                  event.currentTarget.src = `${prefix}/default-icon.svg`;
                  event.currentTarget.srcset = '';
                }}
              />
              <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{item.name}</h1>
            </div>

            {item.lifecycle && (
              <p
                role="note"
                className="border-l-4 border-amber-500 bg-amber-500/10 px-3 py-2 text-sm font-medium"
              >
                <span className="mr-1 font-semibold">{t('details.lifecycle')}:</span>
                {item.lifecycle}
              </p>
            )}

            <p className="max-w-[75ch] leading-7">{item.description}</p>

            <dl className="grid gap-5 sm:grid-cols-2">
              <Fact label={t('sidebar.category')}>
                <span
                  className={cn(
                    'category-badge print-exact inline-flex rounded px-2 py-1 text-sm text-white',
                    categoryColor
                  )}
                >
                  {t(`category.${item.category}`)}
                </span>
              </Fact>
              {armType && (
                <Fact label={t('details.resourceType')}>
                  <CopyBox text={armType} className="mt-0 mr-0" />
                </Fact>
              )}
            </dl>
          </header>

          <Section id="naming" title={t('details.naming')}>
            <dl className="grid gap-5 sm:grid-cols-2">
              <Fact label={t('details.abbreviation')}>
                {item.slug ? <CopyBox text={item.slug} className="mt-0 mr-0" /> : t('details.notAvailable')}
              </Fact>
              <Fact label={t('sidebar.length')}>
                <span className="font-mono">{item.length || t('details.notAvailable')}</span>
              </Fact>
              <Fact label={t('sidebar.validCharacters')} wide>
                {item.restrictions || t('details.notAvailable')}
              </Fact>
              <Fact label={t('details.uniqueness')}>
                {item.scope || t('details.notAvailable')}
              </Fact>
              {item.namingSource && (
                <Fact label={t('details.namingSource')}>
                  {item.namingSource.startsWith('Azure Verified Modules') ? (
                    <ExternalAnchor href={AVM_NAMING_URL}>{item.namingSource}</ExternalAnchor>
                  ) : (
                    item.namingSource
                  )}
                  {item.namingKey && (
                    <span className="block text-sm text-muted-foreground">
                      {t('details.namingKey')} <code className="font-mono">{item.namingKey}</code>
                    </span>
                  )}
                </Fact>
              )}
            </dl>
            {(links.namingRules || links.abbreviations) && (
              <ul className="mt-5 space-y-2 text-sm">
                {links.namingRules && (
                  <li>
                    <ExternalAnchor href={links.namingRules.url}>{links.namingRules.label}</ExternalAnchor>
                  </li>
                )}
                {links.abbreviations && (
                  <li>
                    <ExternalAnchor href={links.abbreviations.url}>
                      {links.abbreviations.label}
                    </ExternalAnchor>
                  </li>
                )}
              </ul>
            )}
          </Section>

          <Section id="code" title={t('details.code')}>
            {examples.length === 0 ? (
              <p className="text-muted-foreground">{t('details.noCode')}</p>
            ) : (
              <>
                <p className="mb-6 text-sm text-muted-foreground">
                  {item.exampleNote || t('details.codeNote')}
                </p>
                <div className="space-y-10">
                  {examples.map(({ facts, preview, ...example }) => {
                    return (
                      <div key={example.id} id={example.id} className="code-example scroll-mt-6">
                        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                          <h3 className="text-lg font-semibold">{example.name}</h3>
                          {example.docs && (
                            <ExternalAnchor href={example.docs} className="text-sm">
                              {t('details.reference', { tool: example.name })}
                            </ExternalAnchor>
                          )}
                        </div>
                        {(facts.length > 0 || preview) && (
                          <p className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                            {facts.map(([label, value]) => (
                              <span key={label}>
                                {label}: <code className="font-mono text-foreground">{value}</code>
                              </span>
                            ))}
                            {preview && (
                              <Badge className="print-exact bg-amber-500 text-white hover:bg-amber-500">
                                {t('versions.preview')}
                              </Badge>
                            )}
                          </p>
                        )}
                        <CodeSnippet codeString={example.code} language={example.language} />
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </Section>

          {dnsClouds.length > 0 && (
            <Section id="private-endpoints" title={t('details.privateEndpoints')}>
              <p className="mb-4 text-sm text-muted-foreground">
                {t('sidebar.privateEndpointsDescription')}
              </p>
              <div className="space-y-6">
                {dnsClouds.map(({ key, label }) => (
                  <div key={key} className="dns-cloud">
                    <h3 className="mb-2 text-lg font-semibold">{t(label)}</h3>
                    {privateEndpoints!.clouds[key]!.map((record) => {
                      const rows: [TranslationKey, string[]][] = [
                        ['sidebar.subResourceNames', record.groups],
                        ['sidebar.privateDnsZoneNames', record.zones],
                        ['sidebar.publicDnsForwarders', record.forwarders],
                      ];
                      return (
                        <dl
                          key={record.groups.join(',')}
                          className="space-y-3 border-b border-border py-3 last:border-b-0"
                        >
                          {rows
                            .filter(([, values]) => values.length > 0)
                            .map(([rowLabel, values]) => (
                              <div key={rowLabel}>
                                <dt className="text-sm text-muted-foreground">{t(rowLabel)}</dt>
                                <dd className="flex flex-wrap">
                                  {values.map((value) => (
                                    <CopyBox key={value} text={value} />
                                  ))}
                                </dd>
                              </div>
                            ))}
                        </dl>
                      );
                    })}
                  </div>
                ))}
              </div>
            </Section>
          )}

          <Section id="links" title={t('details.links')}>
            <ul className="grid gap-3 sm:grid-cols-2">
              {item.learnUrl && (
                <li>
                  <ExternalAnchor href={item.learnUrl}>
                    {t('details.documentation', { source: links.docsLabel })}
                  </ExternalAnchor>
                </li>
              )}
              {item.pricingReferenceUrl && (
                <li>
                  <ExternalAnchor href={item.pricingReferenceUrl}>{t('details.pricing')}</ExternalAnchor>
                </li>
              )}
              {item.portalUrl && (
                <li>
                  <ExternalAnchor href={item.portalUrl}>{links.consoleLabel}</ExternalAnchor>
                </li>
              )}
              {item.terraformUrl && (
                <li>
                  <ExternalAnchor href={item.terraformUrl}>{t('details.terraformRegistry')}</ExternalAnchor>
                </li>
              )}
              {links.shell && (
                <li>
                  <ExternalAnchor href={links.shell.url}>{links.shell.label}</ExternalAnchor>
                </li>
              )}
              <li>
                <ExternalAnchor href={links.calculator.url}>{links.calculator.label}</ExternalAnchor>
              </li>
            </ul>
            <ResourceLocator provider={provider} item={item} />
          </Section>

          <p className="hidden text-xs text-muted-foreground print:block">
            {t('details.printedFrom')} {pageUrl}
          </p>
        </article>
      </div>
    </div>
  );
}
