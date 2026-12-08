/* src/app/page.tsx */

'use client';

import { useState, useEffect, useMemo, type ReactNode } from 'react';
import { useCloudProvider } from '@/contexts/CloudProviderContext';
import * as azureData from '../app/data/azure';
import * as awsData from '../app/data/aws';
import * as googleData from '../app/data/google';
import * as ovhData from '../app/data/ovh';
import * as scalewayData from '../app/data/scaleway';
import PeriodicTable from '@/components/periodic-table';
import Topbar from '@/components/topbar';
import { Categories } from '../app/constants';
import useFullScreen from '@/custom-hooks/use-full-screen';
import Header from '@/components/header';
import { Icons } from '@/components/ui/icons';
import { Label } from '@/components/ui/label';
import useMobile from '@/custom-hooks/use-mobile';
import { useRouter, usePathname } from 'next/navigation';
import { useTranslation } from '@/i18n/LanguageContext';
import { NAVIGATION_START_EVENT } from '@/components/navigation-progress';
import { logger } from '@/lib/logger';
import Mindmap from '@/components/mindmap';
import useViewMode from '@/custom-hooks/use-view-mode';
import { isStandalonePath } from '@/lib/routes';

const providerData = {
  azure: azureData,
  aws: awsData,
  google: googleData,
  ovh: ovhData,
  scaleway: scalewayData,
};

const providerConfig = {
  azure: { name: 'Azure', icon: Icons.Azure },
  aws: { name: 'AWS', icon: Icons.AWS },
  google: { name: 'Google Cloud', icon: Icons.Google },
  ovh: { name: 'OVHcloud', icon: Icons.OVH },
  scaleway: { name: 'Scaleway', icon: Icons.Scaleway },
};

export default function TableWrapper({ children }: { children: ReactNode }) {
  const { provider } = useCloudProvider();
  const data = useMemo(() => providerData[provider], [provider]);
  const config = useMemo(() => providerConfig[provider], [provider]);
  const ProviderIcon = config.icon;

  const [activeElement, setActiveElement] = useState<azureData.Item | null>(null);
  const [open, setOpen] = useState(false);
  const [textSearch, setTextSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<Categories | null>(null);
  const { toggleFullScreen, isFullScreen } = useFullScreen();
  const [view, setView] = useViewMode();
  const isMobile = useMobile();
  const t = useTranslation();

  const navigate = useRouter();
  const pathname = usePathname();

  // Standalone routes (the admin dashboard, the detailed resource pages) render on their own:
  // the layout always mounts this wrapper, so the table is opted out here.
  const isStandaloneRoute = isStandalonePath(pathname);

  // when there's one result left after user searches for an element, set that element as active element only if they hit enter
  // to listen for keystroke it needs to be a usEffect
  useEffect(() => {
    function handleSearchEnter(e: KeyboardEvent) {
      if (e.key === 'Enter') {
        // filter elements by text search
        const filteredElements = data.columns
          .map((group) =>
            group.items.filter(
              (item) =>
                item.name.toLowerCase().includes(textSearch.toLowerCase()) ||
                item.slug.toLowerCase().includes(textSearch.toLowerCase())
            )
          )
          .flat();

        if (filteredElements.length === 1) {
          // go to that element in the url
          logger.debug(
            'search',
            `Single match for "${textSearch}", opening ${filteredElements[0].id}`
          );
          window.dispatchEvent(new Event(NAVIGATION_START_EVENT));
          navigate.push(`/resource/${filteredElements[0].id}`);
        }
      }
    }
    window.addEventListener('keydown', handleSearchEnter);
    return () => {
      window.removeEventListener('keydown', handleSearchEnter);
    };
  }, [textSearch, navigate, data.columns]);

  if (isStandaloneRoute) {
    return <>{children}</>;
  }

  return (
    <main
      className={`relative flex-col min-h-screen items-center justify-center ${
        isFullScreen ? 'p-0' : 'p-8 short:py-3'
      }`}
    >
      <div className="static lg:relative top-0 left-0 w-full lg:flex flex-col items-center justify-center">
        {isFullScreen ? null : (
          <>
            <Header />
            {/* On short windows (`short:`) the title block is compact: smaller icon, no subtitle. */}
            <div className="flex flex-col gap-2 justify-center w-full md:items-center items-center mt-2 mb-8 short:mt-0 short:mb-2">
              {/* Wrapper div to house provider icon, main title, and subtitle */}
              <div className="flex items-center justify-center">
                <ProviderIcon className="h-12 w-12 md:h-16 md:w-16 short:h-10 short:w-10 self-center mr-4" />
                <div className="flex flex-col">
                  <h1 className="md:text-4xl font-bold leading-tight tracking-tighter lg:leading-[1.1] text-2xl">
                    {t('table.title', { provider: config.name })}
                  </h1>
                  <Label className="mt-2 short:hidden">
                    {isMobile
                      ? t('table.subtitleMobile', { provider: config.name })
                      : t('table.subtitle', { provider: config.name })}
                  </Label>
                </div>
              </div>
            </div>
          </>
        )}

        <main
          className={
            isFullScreen
              ? 'flex flex-col justify-center items-center w-full'
              : 'border-border rounded-md w-full'
          }
        >
          {children}

          <Topbar
            providerName={config.name}
            activeCategory={activeCategory}
            isFullScreen={isFullScreen}
            open={open}
            setActiveCategory={setActiveCategory}
            setOpen={setOpen}
            setTextSearch={setTextSearch}
            toggleFullScreen={toggleFullScreen}
            view={view}
            setView={setView}
          />

          {/* Only the visible view is mounted, so it alone carries the export container id. */}
          {view === 'mindmap' ? (
            <Mindmap
              columns={data.columns}
              providerName={config.name}
              ProviderIcon={ProviderIcon}
              textSearch={textSearch}
              activeCategory={activeCategory}
              setActiveCategory={setActiveCategory}
            />
          ) : (
          <PeriodicTable
            activeCategory={activeCategory}
            setActiveCategory={setActiveCategory}
            textSearch={textSearch}
            setActiveElement={setActiveElement}
            setOpen={setOpen}
            zoomLevel={isFullScreen ? 2 : 0}
            columns={data.columns}
            // Phones keep the horizontal scroll: the height fit is for desktop windows.
            fitHeight={isFullScreen || !isMobile}
          />
          )}
        </main>
      </div>
    </main>
  );
}
