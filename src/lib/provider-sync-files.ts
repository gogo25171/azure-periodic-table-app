/* src/lib/provider-sync-files.ts
 *
 * Server-side reads of public/<provider>/code/{sync,changelog}.json. Parsed
 * files are kept in memory until their modification time changes: the
 * changelog of a large provider is a few hundred kilobytes and every resource
 * sheet reads it. A missing or unreadable file resolves to undefined, so the
 * pages simply show less.
 */

import fs from 'fs';
import path from 'path';
import { logger } from '@/lib/logger';
import {
  asChangelogFile,
  asSyncFile,
  type ChangelogFile,
  type SyncFile,
} from '@/lib/provider-sync';

const cache = new Map<string, { mtimeMs: number; value: unknown }>();

function readJson(file: string): unknown {
  try {
    const { mtimeMs } = fs.statSync(file);
    const cached = cache.get(file);
    if (cached && cached.mtimeMs === mtimeMs) return cached.value;
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    cache.set(file, { mtimeMs, value });
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      logger.warn('sync', `${file} is unreadable`, error);
    }
    return undefined;
  }
}

function codeFile(provider: string, name: string, root: string) {
  return path.join(root, 'public', provider, 'code', name);
}

export function readSyncFile(provider: string, root = process.cwd()): SyncFile | undefined {
  return asSyncFile(readJson(codeFile(provider, 'sync.json', root)));
}

export function readChangelogFile(
  provider: string,
  root = process.cwd()
): ChangelogFile | undefined {
  return asChangelogFile(readJson(codeFile(provider, 'changelog.json', root)));
}
