import type { ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * A real link (unlike URLBox): the print stylesheet writes its address after
 * it (`.external-link` in globals.css), so a printed page keeps its links.
 */
export default function ExternalAnchor({
  href,
  children,
  className,
}: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        'external-link inline-flex items-center gap-1.5 font-medium underline decoration-border underline-offset-4 hover:decoration-current',
        className
      )}
    >
      <span>{children}</span>
      <ExternalLink className="h-3.5 w-3.5 shrink-0 print:hidden" aria-hidden />
    </a>
  );
}
