/* src/lib/resource-code.ts
 *
 * Server-side only (it reads the disk). The snippets under
 * public/<provider>/code/{terraform,bicep,arm}/<id>.{tf,bicep,json} are
 * written by the collectors and win over the inline strings of the data file.
 * Shared by the side panel (/resource/[id]) and the detailed page
 * (/resource/[id]/details).
 */

import fs from 'fs';
import path from 'path';
import type { Item } from '@/app/data/azure';
import { logger } from '@/lib/logger';

export type CodeSnippets = { terraformCode: string; bicepCode: string; armCode: string };

export const SNIPPET_SOURCES = [
  { key: 'terraformCode', folder: 'terraform', extension: 'tf' },
  { key: 'bicepCode', folder: 'bicep', extension: 'bicep' },
  { key: 'armCode', folder: 'arm', extension: 'json' },
] as const;

/**
 * Code snippets of a resource: the file of each language when it exists, the
 * inline string of the data file otherwise, an empty string when neither.
 * `root` is the project root (the folder holding public/), for the tests.
 */
export function readCodeSnippets(
  provider: string,
  item: Pick<Item, 'id' | 'terraformCode' | 'bicepCode' | 'armCode'>,
  root: string = process.cwd()
): CodeSnippets {
  const snippets: CodeSnippets = {
    terraformCode: item.terraformCode || '',
    bicepCode: item.bicepCode || '',
    armCode: item.armCode || '',
  };
  for (const { key, folder, extension } of SNIPPET_SOURCES) {
    const file = path.join(root, 'public', provider, 'code', folder, `${item.id}.${extension}`);
    try {
      if (fs.existsSync(file)) snippets[key] = fs.readFileSync(file, 'utf8');
    } catch (error) {
      logger.error('snippets', `Failed to read the ${folder} file of ${item.id}`, error);
    }
  }
  return snippets;
}
