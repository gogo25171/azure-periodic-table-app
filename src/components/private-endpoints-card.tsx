'use client';

import { useTranslation } from '@/i18n/LanguageContext';
import {
  PRIVATE_ENDPOINT_CLOUDS,
  PRIVATE_ENDPOINT_DNS_URL,
  type PrivateEndpointInfo,
  type PrivateEndpointRecord,
} from '@/lib/private-endpoint-types';
import { CopyBox } from './ui/copy-box';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Label } from './ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';

const RECORD_FIELDS = [
  ['groups', 'sidebar.subResourceNames'],
  ['zones', 'sidebar.privateDnsZoneNames'],
  ['forwarders', 'sidebar.publicDnsForwarders'],
] as const;

function ExternalLink({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-sm underline">
      {children}
    </a>
  );
}

function RecordRow({ record }: { record: PrivateEndpointRecord }) {
  const t = useTranslation();
  return (
    <div className="border-b border-border py-4 last:border-b-0">
      {RECORD_FIELDS.filter(([field]) => record[field].length > 0).map(([field, label]) => (
        <div key={field} className="mt-4 first:mt-0">
          <Label>{t(label)}</Label>
          <div className="flex flex-wrap">
            {record[field].map((value) => (
              <CopyBox key={value} text={value} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Private endpoint card of the sidebar: the target resource (the parent when
 * the endpoint is created elsewhere), the DNS records of every cloud in tabs,
 * and the service note when Microsoft documents a caveat.
 */
export function PrivateEndpointsCard({ info }: { info: PrivateEndpointInfo }) {
  const t = useTranslation();
  const clouds = PRIVATE_ENDPOINT_CLOUDS.filter((cloud) => info.clouds[cloud]?.length);

  return (
    <div className="my-6">
      <Card>
        <CardHeader>
          <CardTitle>{t('sidebar.privateEndpoints')}</CardTitle>
          <CardDescription>{t('sidebar.privateEndpointsDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          {info.note && (
            <div role="note" className="mb-4 rounded border-l-4 border-sky-500 bg-sky-50 px-4 py-3 text-sm dark:bg-sky-950/40">
              <p className="mb-1">{info.note.text}</p>
              <ExternalLink href={info.note.url}>{t('privateEndpoints.guidance')}</ExternalLink>
            </div>
          )}

          {info.target && clouds.length > 0 && (
            <div className="mb-4">
              <Label>
                {t(info.related ? 'privateEndpoints.relatedTarget' : 'privateEndpoints.target')}
              </Label>
              <CopyBox text={info.target} />
              <p className="mt-2 text-sm text-muted-foreground">{t('privateEndpoints.groupHint')}</p>
            </div>
          )}

          {clouds.length > 0 && (
            <Tabs defaultValue={clouds[0]}>
              <TabsList>
                {clouds.map((cloud) => (
                  <TabsTrigger key={cloud} value={cloud}>
                    {t(`sidebar.${cloud}`)}
                  </TabsTrigger>
                ))}
              </TabsList>
              {clouds.map((cloud) => (
                <TabsContent key={cloud} value={cloud}>
                  {info.clouds[cloud]?.map((record) => (
                    <RecordRow key={record.groups.join(',')} record={record} />
                  ))}
                </TabsContent>
              ))}
            </Tabs>
          )}

          {clouds.length > 0 && (
            <p className="mt-4 text-sm text-muted-foreground">
              {info.source === 'catalog' && <>{t('privateEndpoints.catalogSource')} </>}
              <ExternalLink href={PRIVATE_ENDPOINT_DNS_URL}>{t('privateEndpoints.reference')}</ExternalLink>
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
