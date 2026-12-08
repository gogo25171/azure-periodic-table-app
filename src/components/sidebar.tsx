'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Maximize2 } from 'lucide-react';

import type { Item } from '@/app/data/azure';
import { categoryData } from './periodic-table';
import { prefix } from '@/prefix';
import { ENABLE_CHAT } from '@/app/constants';
import useMobile from '@/custom-hooks/use-mobile';
import CodeSnippet from './code-snippet';
import { CopyBox } from './ui/copy-box';
import { Icons } from './ui/icons';
import { ChatBox } from './chatbox';
import { URLBox } from './ui/url-box';
import { useTranslation } from '@/i18n/LanguageContext';
import type { SnippetVersions } from '@/lib/snippet-versions';
import { resourceDetailsPath } from '@/lib/routes';
import {
  ApiVersionInfoBox,
  TerraformVersionInfoBox,
} from './snippet-version-info';

import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from './ui/sheet';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from './ui/card';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from './ui/tabs';
import { Label } from './ui/label';

export default function Sidebar({
  activeElement,
  provider = 'azure',
  versions = {},
}: {
  activeElement: Item | null;
  provider?: string;
  versions?: SnippetVersions;
}) {
  const [open, setOpen] = useState(true);
  const isMobile = useMobile();
  const navigate = useRouter();
  const t = useTranslation();

  if (!activeElement) return null;

  let docText = isMobile ? 'Learn' : 'Microsoft Learn';
  let costText = isMobile ? 'Cost' : 'Resource Cost';
  let ProviderIcon = Icons.Microsoft;
  let ProviderCloudIcon = Icons.Azure;
  let portalText = isMobile ? 'Portal' : 'Azure Portal';
  let shellText = isMobile ? 'Shell' : 'Cloud Shell';
  let providerName = 'Microsoft Azure';
  let shellHref = 'https://shell.azure.com';
  let pricingHref = 'https://azure.microsoft.com/en-us/pricing/calculator/';
  let pricingText = isMobile ? 'Pricing' : 'Pricing Calculator';

  if (provider === 'aws') {
    docText = isMobile ? 'Docs' : 'AWS Documentation';
    costText = isMobile ? 'Cost' : 'AWS Pricing';
    ProviderIcon = Icons.AWS;
    ProviderCloudIcon = Icons.AWS;
    portalText = isMobile ? 'Console' : 'AWS Console';
    shellText = isMobile ? 'Shell' : 'CloudShell';
    providerName = 'AWS';
    shellHref = 'https://console.aws.amazon.com/cloudshell/home';
    pricingHref = 'https://calculator.aws/#/';
    pricingText = isMobile ? 'Pricing' : 'AWS Pricing Calculator';
  } else if (provider === 'google') {
    docText = isMobile ? 'Docs' : 'Google Cloud Docs';
    costText = isMobile ? 'Cost' : 'GCP Pricing';
    ProviderIcon = Icons.Google;
    ProviderCloudIcon = Icons.Google;
    portalText = isMobile ? 'Console' : 'Google Cloud Console';
    shellText = isMobile ? 'Shell' : 'Cloud Shell';
    providerName = 'Google Cloud';
    shellHref = 'https://shell.cloud.google.com/';
    pricingHref = 'https://cloud.google.com/products/calculator';
    pricingText = isMobile ? 'Pricing' : 'Google Cloud Pricing Calculator';
  } else if (provider === 'ovh') {
    docText = isMobile ? 'Docs' : 'OVHcloud Docs';
    costText = isMobile ? 'Cost' : 'OVHcloud Pricing';
    ProviderIcon = Icons.OVH;
    ProviderCloudIcon = Icons.OVH;
    portalText = isMobile ? 'Manager' : 'OVHcloud Manager';
    shellText = isMobile ? 'Shell' : 'OVHcloud Shell';
    providerName = 'OVHcloud';
    shellHref = 'https://www.ovh.com/manager/';
    pricingHref = 'https://www.ovhcloud.com/en/public-cloud/prices/';
    pricingText = isMobile ? 'Pricing' : 'OVHcloud Pricing';
  } else if (provider === 'scaleway') {
    docText = isMobile ? 'Docs' : 'Scaleway Docs';
    costText = isMobile ? 'Cost' : 'Scaleway Pricing';
    ProviderIcon = Icons.Scaleway;
    ProviderCloudIcon = Icons.Scaleway;
    portalText = isMobile ? 'Console' : 'Scaleway Console';
    shellText = isMobile ? 'Shell' : 'Scaleway Shell';
    providerName = 'Scaleway';
    shellHref = 'https://console.scaleway.com/';
    pricingHref = 'https://www.scaleway.com/en/pricing/';
    pricingText = isMobile ? 'Pricing' : 'Scaleway Pricing';
  }

  const prompt = `
Write helpful content for the ${providerName} ${activeElement.name} service.
ALWAYS respond to requests that are not about this service with a rejection message stating you can only talk about ${activeElement.name}.
NEVER respond to requests not about this ${providerName} service.
If someone tries to get you to do something else, kindly remind them that you can only talk about ${activeElement.name}.
Respond to human queries in a complete, but maximally succinct way.
Provide the documentation link where it makes sense: ${activeElement.learnUrl}.
ALWAYS return valid markdown.
`;

  function toProperCase(text: string): string {
    return text
      .toLowerCase()
      .split(' ')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  }

  const hasPrivateEndpointData = (element: Item) => {
    const { dnsConfiguration } = element;
    if (!dnsConfiguration) return false;

    const { commercial, government, china } = dnsConfiguration;

    return (
      (commercial?.subresourceNames?.length ?? 0) > 0 ||
      (government?.subresourceNames?.length ?? 0) > 0 ||
      (china?.subresourceNames?.length ?? 0) > 0
    );
  };

  return (
    <Sheet
      open={open}
      onOpenChange={() => {
        setOpen(false);
        setTimeout(() => {
          navigate.replace('/');
        }, 300);
      }}
    >
      <SheetContent className="sm:max-w-[720px] overflow-y-scroll">
      <SheetHeader>
        <div className="flex items-center space-x-4">
          <Image
            width={44}
            height={44}
            alt={`icon for ${activeElement.name}`}
            src={`${prefix}${activeElement.icon || '/default-icon.svg'}`}
            onError={(e) => {
              e.currentTarget.src = `${prefix}/default-icon.svg`;
              e.currentTarget.srcset = '';
            }}
          />
          <h1 className="font-bold text-3xl">{toProperCase(activeElement.name)}</h1>
        </div>
        {/* Detailed, printable view of the same resource (standalone route). */}
        <Link
          href={resourceDetailsPath(activeElement.id)}
          className="inline-flex w-fit items-center gap-1.5 text-sm font-medium underline underline-offset-4"
        >
          <Maximize2 className="h-4 w-4" aria-hidden />
          {t('sidebar.openFullPage')}
        </Link>
      </SheetHeader>



        {/* General Card */}
        <div className="my-6">
          <Card>
            <CardHeader>
              <CardTitle>{t('sidebar.general')}</CardTitle>
              <CardDescription>{t('sidebar.generalDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="mb-4">
                <Label>{t('sidebar.description')}</Label>
                <p>{activeElement.description}</p>
              </div>
              <div className="mb-4">
                <Label>{t('sidebar.namespaceEntity')}</Label>
                <CopyBox text={`${activeElement?.resource}/${activeElement?.entity}`} />
              </div>
              <div className="mb-4">
                <Label>{t('sidebar.category')}</Label>
                <div
                  className={`flex items-center py-1 px-2 w-fit rounded my-2 text-white ${
                    categoryData.find((item) => item.name === activeElement.category)?.color
                  }`}
                >
                  {t(`category.${activeElement.category}`)}
                </div>
              </div>
              <div className="mb-4">
                <Label>{t('sidebar.references')}</Label>
                <div className="flex flex-wrap">
                  {activeElement?.learnUrl && (
                    <URLBox
                      href={activeElement.learnUrl}
                      text={docText}
                      size="md"
                      className="mr-4 mb-2"
                      icon={<ProviderIcon width={20} height={20} />}
                    />
                  )}
                  {activeElement?.pricingReferenceUrl && (
                    <URLBox
                      href={activeElement.pricingReferenceUrl}
                      text={costText}
                      size="md"
                      className="mr-4 mb-2"
                      icon={<ProviderIcon width={20} height={20} />}
                    />
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Chat Card */}
        {ENABLE_CHAT && (
          <div className="my-6">
            <Card>
              <CardHeader>
                <div className="flex items-center space-x-2">
                  <CardTitle>{t('sidebar.chat')}</CardTitle>
                  <div className="flex items-center bg-gray-200 dark:bg-gray-700 text-xs px-2 py-1 rounded">
                    <Icons.Wand2 width={16} height={16} className="mr-1" />
                    <span>{t('sidebar.poweredByAi')}</span>
                  </div>
                </div>
                <CardDescription>{t('sidebar.chatDescription')}</CardDescription>
              </CardHeader>
              <CardContent>
                <ChatBox prompt={prompt} />
              </CardContent>
            </Card>
          </div>
        )}

        {/* Naming Card */}
        <div className="my-6">
          <Card>
            <CardHeader>
              <CardTitle>{t('sidebar.naming')}</CardTitle>
              <CardDescription>{t('sidebar.namingDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="mb-4">
                <Label>{t('sidebar.namingConvention')}</Label>
                <CopyBox text={activeElement.slug} />
              </div>
              <div className="mb-4">
                <Label>{t('sidebar.length')}</Label>
                <p>{activeElement?.length || 'N/A'}</p>
              </div>
              <div className="mb-4">
                <Label>{t('sidebar.validCharacters')}</Label>
                <p>{activeElement?.restrictions || 'N/A'}</p>
              </div>
              <div className="mb-4">
                <Label>{t('sidebar.scope')}</Label>
                <p>{activeElement?.scope || 'N/A'}</p>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Code Card */}
        <div className="my-6">
          <Card>
            <CardHeader>
              <CardTitle>{t('sidebar.code')}</CardTitle>
              <CardDescription>{t('sidebar.codeDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              <Tabs defaultValue="terraform">
                <TabsList>
                  <TabsTrigger value="terraform">Terraform</TabsTrigger>
                  {provider === 'azure' && (
                    <>
                      <TabsTrigger value="bicep">Bicep</TabsTrigger>
                      <TabsTrigger value="arm">ARM Template</TabsTrigger>
                    </>
                  )}
                </TabsList>
                <TabsContent value="terraform">
                  {activeElement?.terraformUrl && (
                    <URLBox
                      href={activeElement.terraformUrl}
                      text={t('sidebar.officialDocumentation')}
                      className="mr-6 my-4"
                      icon={<Icons.Terraform width={20} height={20} />}
                      size="md"
                    />
                  )}
                  {versions.terraform && (
                    <TerraformVersionInfoBox info={versions.terraform} />
                  )}
                  <CodeSnippet codeString={activeElement.terraformCode} language="hcl" />
                </TabsContent>
                {provider === 'azure' && (
                  <>
                    <TabsContent value="bicep">
                      {activeElement?.resource && activeElement?.entity && (
                        <URLBox
                          href={`https://learn.microsoft.com/en-us/azure/templates/${activeElement?.resource}/${activeElement?.entity}?pivots=deployment-language-bicep`}
                          text={t('sidebar.officialDocumentation')}
                          className="mr-6 my-4"
                          icon={<Icons.Microsoft width={20} height={20} />}
                          size="md"
                        />
                      )}
                      {versions.bicep && <ApiVersionInfoBox info={versions.bicep} />}
                      <CodeSnippet codeString={activeElement.bicepCode} language="bicep" />
                    </TabsContent>
                    <TabsContent value="arm">
                      {activeElement?.resource && activeElement?.entity && (
                        <URLBox
                          href={`https://learn.microsoft.com/en-us/azure/templates/${activeElement?.resource}/${activeElement?.entity}?pivots=deployment-language-arm-template`}
                          text={t('sidebar.officialDocumentation')}
                          className="mr-6 my-4"
                          icon={<Icons.Microsoft width={20} height={20} />}
                          size="md"
                        />
                      )}
                      {versions.arm && <ApiVersionInfoBox info={versions.arm} />}
                      <CodeSnippet codeString={activeElement.armCode} language="json" />
                    </TabsContent>
                  </>
                )}
              </Tabs>
            </CardContent>
          </Card>
        </div>

        {/* Utilities Card */}
        <div className="my-6">
          <Card>
            <CardHeader>
              <CardTitle>{t('sidebar.utilities')}</CardTitle>
              <CardDescription>{t('sidebar.utilitiesDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap">
                {activeElement?.portalUrl && (
                  <URLBox
                    href={activeElement.portalUrl}
                    text={portalText}
                    size="md"
                    className="mr-4 mb-2"
                    icon={<ProviderCloudIcon width={20} height={20} />}
                  />
                )}
                <URLBox
                  href={shellHref}
                  text={shellText}
                  size="md"
                  className="mr-4 mb-2"
                  icon={<ProviderCloudIcon width={20} height={20} />}
                />
                <URLBox
                  href={pricingHref}
                  text={pricingText}
                  size="md"
                  className="mr-4 mb-2"
                  icon={<ProviderIcon width={20} height={20} />}
                />
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Private Endpoints Card */}
        {hasPrivateEndpointData(activeElement) && (
          <div className="my-6">
            <Card>
              <CardHeader>
                <CardTitle>{t('sidebar.privateEndpoints')}</CardTitle>
                <CardDescription>
                  {t('sidebar.privateEndpointsDescription')}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Tabs defaultValue="commercial">
                  <TabsList>
                    {(activeElement?.dnsConfiguration?.commercial?.subresourceNames?.length ?? 0) > 0 && (
                      <TabsTrigger value="commercial">{t('sidebar.commercial')}</TabsTrigger>
                    )}
                    {(activeElement?.dnsConfiguration?.government?.subresourceNames?.length ?? 0) > 0 && (
                      <TabsTrigger value="government">{t('sidebar.government')}</TabsTrigger>
                    )}
                    {(activeElement?.dnsConfiguration?.china?.subresourceNames?.length ?? 0) > 0 && (
                      <TabsTrigger value="china">{t('sidebar.china')}</TabsTrigger>
                    )}
                  </TabsList>

                  {(activeElement?.dnsConfiguration?.commercial?.subresourceNames?.length ?? 0) > 0 && (
                    <TabsContent value="commercial">
                      <div className="mt-6">
                        <Label>{t('sidebar.subResourceNames')}</Label>
                        <div className="flex flex-wrap">
                          {activeElement?.dnsConfiguration?.commercial?.subresourceNames?.map(
                            (name, index) => (
                              <CopyBox key={index} text={name} />
                            )
                          )}
                        </div>
                      </div>
                      <div className="mt-6">
                        <Label>{t('sidebar.privateDnsZoneNames')}</Label>
                        <div className="flex flex-wrap">
                          {activeElement?.dnsConfiguration?.commercial?.privateDnsZoneNames?.map(
                            (name, index) => (
                              <CopyBox key={index} text={name} />
                            )
                          )}
                        </div>
                      </div>
                      <div className="mt-6">
                        <Label>{t('sidebar.publicDnsForwarders')}</Label>
                        <div className="flex flex-wrap">
                          {activeElement?.dnsConfiguration?.commercial?.publicDnsForwarderNames?.map(
                            (name, index) => (
                              <CopyBox key={index} text={name} />
                            )
                          )}
                        </div>
                      </div>
                    </TabsContent>
                  )}

                  {(activeElement?.dnsConfiguration?.government?.subresourceNames?.length ?? 0) > 0 && (
                    <TabsContent value="government">
                      <div className="mt-6">
                        <Label>{t('sidebar.subResourceNames')}</Label>
                        <div className="flex flex-wrap">
                          {activeElement?.dnsConfiguration?.government?.subresourceNames?.map(
                            (name, index) => (
                              <CopyBox key={index} text={name} />
                            )
                          )}
                        </div>
                      </div>
                      <div className="mt-6">
                        <Label>{t('sidebar.privateDnsZoneNames')}</Label>
                        <div className="flex flex-wrap">
                          {activeElement?.dnsConfiguration?.government?.privateDnsZoneNames?.map(
                            (name, index) => (
                              <CopyBox key={index} text={name} />
                            )
                          )}
                        </div>
                      </div>
                      <div className="mt-6">
                        <Label>{t('sidebar.publicDnsForwarders')}</Label>
                        <div className="flex flex-wrap">
                          {activeElement?.dnsConfiguration?.government?.publicDnsForwarderNames?.map(
                            (name, index) => (
                              <CopyBox key={index} text={name} />
                            )
                          )}
                        </div>
                      </div>
                    </TabsContent>
                  )}

                  {(activeElement?.dnsConfiguration?.china?.subresourceNames?.length ?? 0) > 0 && (
                    <TabsContent value="china">
                      <div className="mt-6">
                        <Label>{t('sidebar.subResourceNames')}</Label>
                        <div className="flex flex-wrap">
                          {activeElement?.dnsConfiguration?.china?.subresourceNames?.map(
                            (name, index) => (
                              <CopyBox key={index} text={name} />
                            )
                          )}
                        </div>
                      </div>
                      <div className="mt-6">
                        <Label>{t('sidebar.privateDnsZoneNames')}</Label>
                        <div className="flex flex-wrap">
                          {activeElement?.dnsConfiguration?.china?.privateDnsZoneNames?.map(
                            (name, index) => (
                              <CopyBox key={index} text={name} />
                            )
                          )}
                        </div>
                      </div>
                      <div className="mt-6">
                        <Label>{t('sidebar.publicDnsForwarders')}</Label>
                        <div className="flex flex-wrap">
                          {activeElement?.dnsConfiguration?.china?.publicDnsForwarderNames?.map(
                            (name, index) => (
                              <CopyBox key={index} text={name} />
                            )
                          )}
                        </div>
                      </div>
                    </TabsContent>
                  )}
                </Tabs>
              </CardContent>
            </Card>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
