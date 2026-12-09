'use client';

/* src/lib/use-public-settings.ts */

import { useEffect, useState } from 'react';
import { logger } from '@/lib/logger';
import { prefix } from '@/prefix';
import { PUBLIC_SETTINGS_OFF, PUBLIC_SETTINGS_PATH, parsePublicSettings, type PublicSettings } from './public-settings';

let request: Promise<PublicSettings> | undefined;

/** Fetched once per page load and shared by every component. */
function loadPublicSettings(): Promise<PublicSettings> {
  request ??= fetch(`${prefix}${PUBLIC_SETTINGS_PATH}`, { cache: 'no-store' })
    .then((response) => (response.ok ? response.json() : null))
    .then(parsePublicSettings)
    .catch((error) => {
      logger.warn('settings', 'Cannot read the runtime settings, every switch stays off', error);
      return PUBLIC_SETTINGS_OFF;
    });
  return request;
}

/**
 * Runtime switches of /admin as the page sees them. Everything is off until
 * the server answers, and stays off without a server (static export).
 */
export function usePublicSettings(): PublicSettings {
  const [settings, setSettings] = useState<PublicSettings>(PUBLIC_SETTINGS_OFF);
  useEffect(() => {
    let active = true;
    loadPublicSettings().then((value) => {
      if (active) setSettings(value);
    });
    return () => {
      active = false;
    };
  }, []);
  return settings;
}
