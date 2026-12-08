/* src/components/view-switcher.tsx */

import { LayoutGrid, Network, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTranslation } from '@/i18n/LanguageContext';
import type { TranslationKey } from '@/i18n/dictionaries';
import { VIEW_MODES, type ViewMode } from '@/lib/views';

/**
 * Icon and label of every view. The Record type makes TypeScript ask for an
 * entry as soon as a view is added to VIEW_MODES (see src/lib/views.ts).
 */
const VIEW_OPTIONS: Record<ViewMode, { labelKey: TranslationKey; Icon: LucideIcon }> = {
  table: { labelKey: 'view.table', Icon: LayoutGrid },
  mindmap: { labelKey: 'view.mindmap', Icon: Network },
};

/** Toolbar segmented control between the renderings of the same data. */
export function ViewSwitcher({
  view,
  setView,
  className,
}: {
  view: ViewMode;
  setView: (view: ViewMode) => void;
  className?: string;
}) {
  const t = useTranslation();

  return (
    <div
      role="group"
      aria-label={t('view.label')}
      className={cn('inline-flex h-10 shrink-0 items-center rounded-md bg-secondary p-1', className)}
    >
      {VIEW_MODES.map((value) => {
        const { labelKey, Icon } = VIEW_OPTIONS[value];
        const label = t(labelKey);
        const isActive = view === value;
        return (
          <button
            key={value}
            type="button"
            title={label}
            aria-pressed={isActive}
            onClick={() => setView(value)}
            className={cn(
              'inline-flex h-8 items-center gap-2 rounded px-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              isActive
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            <span className="sr-only 2xl:not-sr-only">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
