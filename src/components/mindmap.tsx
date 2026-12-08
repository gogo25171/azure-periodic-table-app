/* src/components/mindmap.tsx
 *
 * The mindmap view: the provider in the middle, one box per category around
 * it (left and right), each box listing its resources with their icon. Same
 * data, search and category filter as the periodic table, only the rendering
 * changes.
 *
 * The connectors are plain bordered <span>s rather than SVG, so html2canvas
 * draws them as-is in the PNG export. Their geometry needs no measuring: both
 * sides are vertically centred on the provider, and every box attaches by its
 * middle, so the provider line always lands between the first and the last box.
 */

import { useMemo, type ComponentType, type Dispatch, type SetStateAction } from 'react';
import Image from 'next/image';
import type { Categories } from '@/app/constants';
import type { ColumnType, Item } from '@/app/data/azure';
import { categoryData } from '@/components/periodic-table';
import { useTranslation } from '@/i18n/LanguageContext';
import ConditionalLink from '@/lib/ConditionalLink';
import { branchWeight, buildMindmap, splitBranches, type MindmapBranch } from '@/lib/mindmap';
import { cn } from '@/lib/utils';
import { prefix } from '@/prefix';

const CONNECTOR = 'hidden lg:block absolute bg-muted-foreground/50';

const categoryOrder = categoryData.map((category) => category.name);

export default function Mindmap({
  columns,
  providerName,
  ProviderIcon,
  textSearch,
  activeCategory,
  setActiveCategory,
}: {
  columns: ColumnType[];
  providerName: string;
  ProviderIcon: ComponentType<{ className?: string }>;
  textSearch: string;
  activeCategory: Categories | null;
  setActiveCategory: Dispatch<SetStateAction<Categories | null>>;
}) {
  const t = useTranslation();

  const branches = useMemo(
    () => buildMindmap(columns, categoryOrder, { textSearch, activeCategory }),
    [columns, textSearch, activeCategory]
  );
  const [left, right] = useMemo(() => splitBranches(branches, branchWeight), [branches]);
  const shown = branches.reduce((sum, branch) => sum + branch.items.length, 0);

  const toggleCategory = (category: Categories) =>
    setActiveCategory((previous) => (previous === category ? null : category));

  return (
    // download.tsx resets the style of this parent in its export copy.
    <div className="w-full">
      <div
        id="exportable-table-container"
        data-export-name="mindmap"
        className="bg-background text-foreground p-4 md:p-6"
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:items-center lg:gap-0">
          {/* Below lg the sides dissolve into the parent grid, so the boxes simply wrap. */}
          <div className="contents lg:flex lg:flex-col lg:order-1">
            {left.map((branch, i) => (
              <BranchBox
                key={branch.category}
                branch={branch}
                side="left"
                position={positionOf(i, left.length)}
                isSelected={activeCategory === branch.category}
                onToggle={toggleCategory}
              />
            ))}
          </div>

          <div className="relative order-first flex justify-center sm:col-span-2 lg:order-2 lg:col-span-1 lg:px-10">
            {left.length > 0 && <span className={cn(CONNECTOR, 'left-0 top-1/2 h-0.5 w-10')} />}
            {right.length > 0 && <span className={cn(CONNECTOR, 'right-0 top-1/2 h-0.5 w-10')} />}
            <div className="flex flex-col items-center gap-1 rounded-2xl border-2 border-foreground/20 bg-card px-6 py-4 text-center shadow-md">
              <ProviderIcon className="h-12 w-12" />
              <span className="text-lg font-bold leading-tight">{providerName}</span>
              <span className="text-xs text-muted-foreground">
                {t(shown === 1 ? 'mindmap.resource' : 'mindmap.resources', { count: shown })}
              </span>
            </div>
          </div>

          <div className="contents lg:flex lg:flex-col lg:order-3">
            {right.map((branch, i) => (
              <BranchBox
                key={branch.category}
                branch={branch}
                side="right"
                position={positionOf(i, right.length)}
                isSelected={activeCategory === branch.category}
                onToggle={toggleCategory}
              />
            ))}
          </div>

          {branches.length === 0 && (
            <p className="order-last py-8 text-center text-sm text-muted-foreground sm:col-span-2 lg:col-span-3">
              {t('mindmap.noMatch', { search: textSearch })}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

type Position = 'only' | 'first' | 'middle' | 'last';

function positionOf(index: number, count: number): Position {
  if (count === 1) return 'only';
  if (index === 0) return 'first';
  return index === count - 1 ? 'last' : 'middle';
}

/** The piece of the vertical spine drawn by one box, from its middle or edge. */
const SPINE: Record<Position, string | null> = {
  only: null,
  first: 'top-1/2 bottom-0',
  middle: 'top-0 bottom-0',
  last: 'top-0 bottom-1/2',
};

function BranchBox({
  branch,
  side,
  position,
  isSelected,
  onToggle,
}: {
  branch: MindmapBranch;
  side: 'left' | 'right';
  position: Position;
  isSelected: boolean;
  onToggle: (category: Categories) => void;
}) {
  const t = useTranslation();
  const { category, items, total, isActive } = branch;
  const color = categoryData.find((c) => c.name === category)?.color;
  const spine = SPINE[position];
  const edge = side === 'left' ? 'right-0' : 'left-0';

  return (
    // The padding (not a gap) keeps the spine pieces of consecutive boxes touching.
    <div className={cn('relative lg:py-2', side === 'left' ? 'lg:pr-10' : 'lg:pl-10')}>
      <span className={cn(CONNECTOR, edge, 'top-1/2 h-0.5 w-10')} />
      {spine && <span className={cn(CONNECTOR, edge, spine, 'w-0.5')} />}

      <section
        className={cn(
          'overflow-hidden rounded-lg border bg-card shadow-sm transition-opacity',
          isActive ? 'opacity-100' : 'opacity-50'
        )}
      >
        <div className={cn('h-1.5', isActive ? color : 'bg-gray-400')} />
        <button
          type="button"
          onClick={() => onToggle(category)}
          aria-pressed={isSelected}
          className="flex w-full items-start justify-between gap-3 px-3 pb-2 pt-2 text-left hover:bg-accent/50"
        >
          <span className="min-w-0">
            <span className="block font-semibold leading-tight">{t(`category.${category}`)}</span>
            <span className="block text-xs italic text-muted-foreground">
              {t(`categorySubtitle.${category}`)}
            </span>
          </span>
          <span
            className={cn(
              'mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-xs font-medium text-white',
              isActive ? color : 'bg-gray-400'
            )}
          >
            {items.length === total ? total : `${items.length}/${total}`}
          </span>
        </button>

        <ul className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-x-2 border-t px-2 py-2">
          {items.map((item) => (
            <ResourceRow key={item.id} item={item} isActive={isActive} />
          ))}
        </ul>
      </section>
    </div>
  );
}

/** Inactive boxes are not links, like the dimmed table cells. */
function ResourceRow({ item, isActive }: { item: Item; isActive: boolean }) {
  return (
    <li title={`${item.name} (${item.slug})`}>
      <ConditionalLink
        showLink={isActive}
        href={`/resource/${item.id}`}
        shallow={true}
        className="block rounded hover:bg-accent"
      >
        <span className="flex items-center gap-2 px-1.5 py-1 text-sm leading-tight">
          <Image
            alt=""
            width={16}
            height={16}
            className="inline-block h-4 w-4 shrink-0"
            src={`${prefix}${item.icon || '/default-icon.svg'}`}
            onError={(e) => {
              e.currentTarget.src = `${prefix}/default-icon.svg`;
              e.currentTarget.srcset = '';
            }}
          />
          <span className="min-w-0 break-words">{item.name}</span>
        </span>
      </ConditionalLink>
    </li>
  );
}
