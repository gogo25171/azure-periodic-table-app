/* src/server/catalog-example.ts */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Item } from '@/app/data/azure';

export const EXAMPLE_FORMATS = ['terraform', 'bicep', 'arm'] as const;
export type ExampleFormat = (typeof EXAMPLE_FORMATS)[number];

const extensions: Record<ExampleFormat, string> = {
  terraform: '.tf',
  bicep: '.bicep',
  arm: '.json',
};

const inline: Record<ExampleFormat, keyof Item> = {
  terraform: 'terraformCode',
  bicep: 'bicepCode',
  arm: 'armCode',
};

/**
 * Code example of a resource, with the same precedence as the resource page:
 * `public/<provider>/code/<format>/<id>.<ext>` when it exists, otherwise the
 * inline string of the dataset. Returns an empty string when there is none.
 */
export async function readExample(
  provider: string,
  item: Item,
  format: ExampleFormat
): Promise<string> {
  // Ids and providers come from the dataset, never from the request, but keep
  // the path inside public/ regardless.
  if (!/^[a-z0-9-]+$/i.test(provider) || !/^[a-z0-9._-]+$/i.test(item.id)) return '';
  const file = path.join(
    process.cwd(),
    'public',
    provider,
    'code',
    format,
    item.id + extensions[format]
  );
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const fallback = item[inline[format]];
  return typeof fallback === 'string' ? fallback : '';
}
