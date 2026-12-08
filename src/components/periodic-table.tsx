import { useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { Column } from './column';
import { CategorySelector, type CategoryData } from './category-selector';
import { Item, ColumnType } from '@/app/data/azure';
import { Categories } from '@/app/constants';
import { colorConfig } from '@/config';
import { computeFitScale } from '@/lib/fit-scale';
import { hasSearchMatch } from '@/lib/search';
import { useTranslation } from '@/i18n/LanguageContext';

export const categoryData: CategoryData = [
  { name: Categories.GENERAL, color: colorConfig.gray },
  { name: Categories.NETWORKING, color: colorConfig.red },
  { name: Categories.COMPUTEANDWEB, color: colorConfig.orange },
  { name: Categories.CONTAINERS, color: colorConfig.yellow },
  { name: Categories.DATABASES, color: colorConfig.lime },
  { name: Categories.STORAGE, color: colorConfig.green },
  { name: Categories.AIANDML, color: colorConfig.cyan },
  { name: Categories.ANALYTICSANDIOT, color: colorConfig.blue },
  { name: Categories.VIRTUALDESKTOP, color: colorConfig.indigo },
  { name: Categories.DEVTOOLS, color: colorConfig.violet },
  { name: Categories.INTEGRATION, color: colorConfig.fuchsia },
  { name: Categories.MIGRATION, color: colorConfig.pink },
  { name: Categories.SECURITY, color: colorConfig.teal },
  { name: Categories.MANAGEMENT, color: colorConfig.rose },
];

export default function PeriodicTable({
  setOpen,
  setActiveElement,
  activeCategory,
  setActiveCategory,
  textSearch,
  zoomLevel,
  columns,
  fitHeight = false,
}: {
  setOpen: Dispatch<SetStateAction<boolean>>;
  activeCategory: Categories | null;
  setActiveCategory: Dispatch<SetStateAction<Categories | null>>;
  setActiveElement: Dispatch<SetStateAction<Item | null>>;
  textSearch: string;
  zoomLevel: 0 | 1 | 2;
  columns: ColumnType[];
  /** Also shrink the table to the height left in the window (desktop and full screen). */
  fitHeight?: boolean;
}) {
  const { outerRef, innerRef, scale, offset, width, height } = useFitToWindow(fitHeight, columns);
  const t = useTranslation();
  const noMatch = textSearch !== '' && !hasSearchMatch(columns, textSearch);

  return (
    <div ref={outerRef} className="relative w-full overflow-x-auto overflow-y-hidden">
      {/* Empty state, laid over the greyed-out table: it changes neither the
          layout (and so the fit) nor the exported image. */}
      {noMatch && (
        <p
          role="status"
          className="pointer-events-none absolute inset-x-0 top-1/3 z-20 mx-auto w-fit max-w-[90%] rounded-md border border-border bg-background/90 px-4 py-2 text-center text-sm shadow-lg"
        >
          {t('table.noMatch', { query: textSearch })}
        </p>
      )}
      {/* Takes the scaled size, so the page only scrolls when the table is at its minimum scale. */}
      <div className="overflow-hidden" style={{ width, height, marginLeft: offset }}>
        <div
          ref={innerRef}
          id="exportable-table-container"
          className="flex-col-reverse p-4 flex w-max xl:flex-row xl:gap-8 text-white items-start py-6 flex-nowrap"
          style={{ transform: `scale(${scale})`, transformOrigin: 'top left' }}
        >
          <div className="flex justify-start items-start">
            {columns.map((group, i) => (
              <Column
                select={() => setOpen(true)}
                activeCategory={activeCategory}
                setActiveCategory={setActiveCategory}
                key={i}
                items={group.items}
                textSearch={textSearch}
                setActiveElement={setActiveElement}
                categoryData={categoryData}
                zoomLevel={zoomLevel}
              />
            ))}
          </div>
          <CategorySelector
            activeCategory={activeCategory}
            setActiveCategory={setActiveCategory}
            categoryData={categoryData}
          />
        </div>
      </div>
    </div>
  );
}

/** Sum of the bottom paddings and borders of the ancestors: the page margin under the table. */
function bottomGap(element: HTMLElement): number {
  let gap = 0;
  for (let node = element.parentElement; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    gap += (parseFloat(style.paddingBottom) || 0) + (parseFloat(style.borderBottomWidth) || 0);
  }
  return gap;
}

/**
 * Shrinks the table (tiles and category legend) so that it fits the available
 * width, and the window height too when `fitHeight` is set. Only a CSS
 * transform is applied, so the content keeps its natural size; `download.tsx`
 * removes the transform from the copy it exports.
 */
function useFitToWindow(fitHeight: boolean, columns: ColumnType[]) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ scale: number; offset: number; width?: number; height?: number }>({
    scale: 1,
    offset: 0,
  });

  useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;

    const update = () => {
      // offsetWidth and offsetHeight ignore the transform: natural size.
      const width = inner.offsetWidth;
      const naturalHeight = inner.offsetHeight;
      const available = outer.clientWidth;
      // Page coordinates, so that a scrolled page gives the same result.
      const top = Math.max(outer.getBoundingClientRect().top + window.scrollY, 0);
      const scale = computeFitScale({
        naturalWidth: width,
        naturalHeight,
        availableWidth: available,
        availableHeight: fitHeight
          ? window.innerHeight - top - bottomGap(outer) - 4
          : undefined,
      });
      const next = {
        scale,
        offset: Math.max(0, (available - width * scale) / 2),
        width: Math.floor(width * scale),
        height: Math.ceil(naturalHeight * scale),
      };
      setFit((prev) =>
        prev.scale === next.scale &&
        prev.offset === next.offset &&
        prev.width === next.width &&
        prev.height === next.height
          ? prev
          : next
      );
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(outer);
    observer.observe(inner);
    // The header above the table changes height too (language, provider name).
    observer.observe(document.body);
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [fitHeight, columns]);

  return { outerRef, innerRef, ...fit };
}
