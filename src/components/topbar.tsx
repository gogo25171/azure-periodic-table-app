import { Expand, FilterIcon, Shrink } from 'lucide-react';
import { Download } from './download';
import Search from './search';
import { Share } from './share';
import { ConnectAgent } from './connect-agent';
import { Button } from './ui/button';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { categoryData } from './periodic-table';
import { Categories } from '@/app/constants';
import { useTranslation } from '@/i18n/LanguageContext';
import { ViewSwitcher } from './view-switcher';
import type { ViewMode } from '@/lib/views';

export default function Topbar({
  setTextSearch,
  toggleFullScreen,
  isFullScreen,
  setOpen,
  open,
  activeCategory,
  setActiveCategory,
  providerName,
  view,
  setView,
}: {
  setTextSearch: Function;
  toggleFullScreen: Function;
  isFullScreen: boolean;
  setOpen: Function;
  open: boolean;
  activeCategory: Categories | null;
  setActiveCategory: Function;
  providerName: string;
  view: ViewMode;
  setView: (view: ViewMode) => void;
}) {
  const t = useTranslation();

  return (
    <div className="flex justify-center  items-center w-full border-b border-border p-4 short:py-2">
      <div className="hidden lg:flex flex-1 mr-auto w-full xl:w-auto">
        <Share />
        <Download />
        <ConnectAgent />
      </div>

      <div className="flex justify-center items-center w-full xl:w-auto">
        <Search
          className="mx-2 flex-2"
          setTextSearch={setTextSearch}
          placeholder={t('topbar.searchPlaceholder', { provider: providerName })}
        />
        <div className="flex xl:hidden">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                onClick={() => setOpen((prev: boolean) => !prev)}
                variant={'secondary'}
                aria-label={t('topbar.filter')}
              >
                <FilterIcon className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className=" justify-center items-center flex-col max-h-52 overflow-scroll">
              {categoryData.map((item, i) => {
                const isActive =
                  activeCategory === null || activeCategory === item.name;
                return (
                  <DropdownMenuItem
                    key={i}
                    className="justify-center items-center"
                  >
                    <Button
                      onClick={() => {
                        setActiveCategory((prev: string) =>
                          prev === item.name ? null : item.name
                        );
                        setOpen(false);
                      }}
                      variant={'ghost'}
                      className={`flex justify-start items-center w-full ${
                        isActive ? 'brightness-100' : 'brightness-75'
                      }  hover:brightness-90`}
                    >
                      <div
                        className={`px-1 lg:mx-0 w-6 h-6 rounded my-1 ${item.color}`}
                      ></div>
                      <span className="text-sm px-2">
                        {t(`category.${item.name}`)}
                      </span>
                    </Button>
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <ViewSwitcher className="ml-2" view={view} setView={setView} />
      </div>

      <div className=" hidden lg:flex flex-1 justify-end items-center ml-auto">
        <Button
          variant={'secondary'}
          onClick={() => {
            toggleFullScreen();
          }}
          className=""
          aria-label={
            isFullScreen ? t('topbar.exitFullScreen') : t('topbar.fullScreen')
          }
        >
          {isFullScreen ? (
            <Shrink className="w-4 h-4" />
          ) : (
            <Expand className="w-4 h-4" />
          )}
        </Button>
      </div>
    </div>
  );
}
