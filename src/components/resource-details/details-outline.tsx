'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { useTranslation } from '@/i18n/LanguageContext';

export type OutlineSection = { id: string; label: string; level?: 1 | 2 };

/** Offset (px) under which a heading counts as the one being read. */
const READING_LINE = 96;

/**
 * Table of contents of the detailed page. The entry of the section being read
 * is highlighted as the page scrolls; the last one wins at the bottom of the
 * page, where the last sections may be too short to reach the reading line.
 */
export default function DetailsOutline({
  sections,
  className,
}: {
  sections: OutlineSection[];
  className?: string;
}) {
  const t = useTranslation();
  const [active, setActive] = useState(sections[0]?.id);

  // A new array comes with every render of the page: key the effect on the ids.
  const ids = sections.map(({ id }) => id).join(' ');

  useEffect(() => {
    const headings = ids
      .split(' ')
      .map((id) => document.getElementById(id))
      .filter((element): element is HTMLElement => element !== null);
    let frame = 0;

    function update() {
      frame = 0;
      const atBottom =
        window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      const current = atBottom
        ? headings[headings.length - 1]
        : headings.filter((heading) => heading.getBoundingClientRect().top <= READING_LINE).pop();
      setActive(current?.id ?? headings[0]?.id);
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(update);
    }

    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [ids]);

  return (
    <nav aria-label={t('details.onThisPage')} className={cn('text-sm', className)}>
      <p className="mb-3 font-medium">{t('details.onThisPage')}</p>
      <ul className="border-l border-border">
        {sections.map(({ id, label, level = 1 }) => (
          <li key={id}>
            <a
              href={`#${id}`}
              aria-current={active === id ? 'location' : undefined}
              className={cn(
                '-ml-px block border-l-2 border-transparent py-1 text-muted-foreground transition-colors hover:text-foreground',
                level === 2 ? 'pl-7 text-xs' : 'pl-4',
                active === id && 'border-foreground font-medium text-foreground'
              )}
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
