'use client';

import { useEffect, useState } from 'react';
import { useTheme } from 'next-themes';
import { Monitor } from 'lucide-react';
import { themes } from '@/lib/utils';
import { useTranslation } from '@/i18n/LanguageContext';
import type { TranslationKey } from '@/i18n/dictionaries';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { Icons } from './ui/icons';

type ThemeChoice = {
  value: string;
  labelKey: TranslationKey;
  Icon: React.ComponentType<{ className?: string }>;
};

/** `system` follows the operating system, and changes with it at runtime. */
const THEME_CHOICES: ThemeChoice[] = [
  { value: themes.LIGHT, labelKey: 'header.lightMode', Icon: Icons.Sun },
  { value: themes.DARK, labelKey: 'header.darkMode', Icon: Icons.Moon },
  { value: themes.SYSTEM, labelKey: 'header.systemMode', Icon: Monitor },
];

/**
 * Light / dark / system theme menu. The icon shows the *choice* (`theme`), so
 * the system mode keeps its own icon; the colours of the page follow the
 * *applied* theme (`resolvedTheme`), which next-themes puts on <html>.
 */
export default function ThemeSelector({
  variant = 'icon',
}: {
  /** `icon` for the desktop navbar, `full` for the mobile sheet. */
  variant?: 'icon' | 'full';
}) {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const t = useTranslation();

  // The theme is only known in the browser: render a placeholder until then.
  useEffect(() => {
    setMounted(true);
  }, []);

  const current =
    THEME_CHOICES.find((choice) => choice.value === theme) ?? THEME_CHOICES[2];
  const applied =
    resolvedTheme === themes.DARK ? t('header.darkMode') : t('header.lightMode');
  // "System Mode (Dark Mode)": says what the operating system currently gives.
  const label =
    current.value === themes.SYSTEM
      ? `${t(current.labelKey)} (${applied})`
      : t(current.labelKey);
  const iconClass = variant === 'full' ? 'h-6 w-6' : 'h-5 w-5';

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          aria-label={`${t('header.theme')}: ${label}`}
          title={mounted ? label : undefined}
          className={
            variant === 'full'
              ? 'w-full flex justify-start items-center my-2'
              : ''
          }
        >
          {mounted ? (
            <current.Icon className={iconClass} />
          ) : (
            <div className={iconClass} />
          )}
          {variant === 'full' && (
            <span className="px-4 font-bold text-lg">
              {mounted ? label : t('header.theme')}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {THEME_CHOICES.map(({ value, labelKey, Icon }) => (
          <DropdownMenuItem
            key={value}
            onClick={() => setTheme(value)}
            className="flex items-center gap-2 cursor-pointer"
          >
            <Icon className="h-4 w-4" />
            <span>{t(labelKey)}</span>
            {mounted && theme === value && (
              <Icons.Check className="h-4 w-4 ml-auto" />
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
