#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, loadDataAudit } from './lib/load-ts.mjs';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const update = args.includes('--update');
if (args.some((arg) => !['--dry-run', '--update'].includes(arg))) {
  throw new Error('Usage: yarn icons:sync [--dry-run] [--update]');
}

const mapFile = path.join(ROOT, 'scripts', 'icon-map.json');
const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
const repo = 'glincker/thesvg';
const revision = update
  ? execFileSync('git', ['ls-remote', '--exit-code', `https://github.com/${repo}.git`, 'HEAD'], { encoding: 'utf8' }).split(/\s/)[0]
  : map.$revision;
if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error('Invalid theSVG revision');

async function downloadIcon(slug) {
  const url = `https://raw.githubusercontent.com/${repo}/${revision}/public/icons/${slug}/default.svg`;
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!/<svg[\s>]/.test(bytes.toString('utf8'))) throw new Error(`Expected an SVG from ${url}`);
  return bytes;
}

function setIcon(source, id, icon) {
  const start = source.indexOf(`id: '${id}'`);
  if (start === -1) throw new Error(`Unknown id "${id}"`);
  const next = source.indexOf("id: '", start + 1);
  const end = next === -1 ? source.length : next;
  const block = source.slice(start, end);
  if (!/icon: '[^']*'/.test(block)) throw new Error(`No icon field for "${id}"`);
  return source.slice(0, start) + block.replace(/icon: '[^']*'/, `icon: '${icon}'`) + source.slice(end);
}

const { providerDatasets } = loadDataAudit();
const downloads = new Map();
const writes = new Map();
for (const [provider, entries] of Object.entries(map)) {
  if (provider.startsWith('$')) continue;
  const items = new Map(providerDatasets[provider].columns.flatMap((c) => c.items).map((item) => [item.id, item]));
  const dataFile = path.join(ROOT, 'src', 'app', 'data', `${provider}.ts`);
  const original = fs.readFileSync(dataFile, 'utf8');
  let source = original;
  for (const [id, slug] of Object.entries(entries)) {
    const item = items.get(id);
    if (!item || !/^[a-z0-9-]+$/.test(slug)) throw new Error(`Invalid icon mapping: ${provider}/${id}`);
    const folder = item.category.replace(/\s*&\s*/g, ' and ');
    const icon = `/${provider}/icons/${folder}/${slug}.svg`;
    const dest = path.join(ROOT, 'public', icon);
    if (update || !fs.existsSync(dest)) {
      if (!downloads.has(slug)) downloads.set(slug, await downloadIcon(slug));
      const bytes = downloads.get(slug);
      // Git can check out SVG text with CRLF on Windows.
      const local = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : null;
      if (local?.replace(/\r\n/g, '\n') !== bytes.toString('utf8').replace(/\r\n/g, '\n')) {
        writes.set(dest, bytes);
      }
    }
    if (item.icon !== icon) source = setIcon(source, id, icon);
  }
  if (source !== original) writes.set(dataFile, source);
}
// Record the new revision only after every requested icon has been retrieved.
if (revision !== map.$revision) {
  map.$revision = revision;
  writes.set(mapFile, JSON.stringify(map, null, 2) + '\n');
}
for (const [file, contents] of writes) {
  console.log(path.relative(ROOT, file));
  if (!dryRun) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  }
}
console.log(`${writes.size} file(s) ${dryRun ? 'would change' : 'updated'}; theSVG ${revision}.`);
