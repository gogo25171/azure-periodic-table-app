'use client';

import Script from 'next/script';
import { analyticsEnabled, umamiConfig } from '@/lib/analytics';
import { usePublicSettings } from '@/lib/use-public-settings';

/**
 * Umami tracking script: needs the build-time NEXT_PUBLIC_UMAMI_* variables
 * and the runtime usage switch (USAGE_TRACKING_ENABLED or /admin). While the
 * script is absent, `trackEvent` does nothing.
 */
export function UmamiScript() {
  const { usage } = usePublicSettings();
  if (!analyticsEnabled || !usage.enabled) return null;
  return (
    <Script defer strategy="afterInteractive" src={umamiConfig.scriptUrl} data-website-id={umamiConfig.websiteId} />
  );
}
