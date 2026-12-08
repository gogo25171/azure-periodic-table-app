/* src/lib/utils.ts */

import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const themes = {
  LIGHT: 'light',
  DARK: 'dark',
  SYSTEM: 'system',
};

export const size = {
  SMALL: 'small',
  MEDIUM: 'medium',
  LARGE: 'large',
};
