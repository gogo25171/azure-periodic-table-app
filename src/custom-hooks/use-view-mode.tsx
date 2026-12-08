import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_VIEW_MODE,
  VIEW_MODE_STORAGE_KEY,
  isViewMode,
  type ViewMode,
} from '@/lib/views';
import { logger } from '@/lib/logger';

/**
 * The rendering picked in the toolbar (periodic table, mindmap...), kept in
 * localStorage like the language: it is a reading preference, not a property
 * of the data. As with the language, the first render uses the default so that
 * it matches the server output; the stored choice is applied once mounted.
 */
export default function useViewMode(): [ViewMode, (view: ViewMode) => void] {
  const [view, setViewState] = useState<ViewMode>(DEFAULT_VIEW_MODE);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
      if (isViewMode(stored)) setViewState(stored);
    } catch (error) {
      logger.warn('view', 'Unable to read the stored view', error);
    }
  }, []);

  const setView = useCallback((next: ViewMode) => {
    setViewState(next);
    logger.info('view', `View switched to ${next}`);
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, next);
    } catch (error) {
      logger.warn('view', 'Unable to persist the view', error);
    }
  }, []);

  return [view, setView];
}
