/* src/server/data-dir.ts */

import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * Optional directory where the server keeps its runtime state: the admin
 * settings (`settings.json`), the API tokens created from /admin
 * (`tokens.json`, hashes only) and the call log (`calls.jsonl`). In Docker it is
 * a named volume (see docker/compose.yml). Unset, everything stays in memory
 * and is lost on restart.
 */
export type DataDir = {
  /** Absolute path, when DATA_DIR is set and acceptable. */
  path?: string;
  /** Why DATA_DIR was refused, e.g. because it points inside public/. */
  error?: string;
};

/**
 * Resolves DATA_DIR against the working directory. A directory inside
 * `public/` is refused: Next would serve the settings and the log to anyone.
 */
export function resolveDataDir(
  value: string | undefined = process.env.DATA_DIR,
  root: string = process.cwd()
): DataDir {
  const raw = value?.trim();
  if (!raw) return {};
  const absolute = path.resolve(root, raw);
  const publicDir = path.resolve(root, 'public');
  const relative = path.relative(publicDir, absolute);
  if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) {
    return { error: 'DATA_DIR must not be inside public/, which Next serves to anyone' };
  }
  return { path: absolute };
}

/** Creates the directory if needed and tells whether the server can write in it. */
export function ensureWritable(directory: string | undefined): boolean {
  if (!directory) return false;
  try {
    fs.mkdirSync(directory, { recursive: true });
    fs.accessSync(directory, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Writes through a temporary file renamed over the target, so a crash never
 * leaves half a file. The file is readable by the server user only.
 */
export function writeFileAtomic(file: string, content: string): void {
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temporary, content, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}
