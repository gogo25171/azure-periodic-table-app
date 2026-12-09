/* tests/call-log.test.mjs
 *
 * Call log of the public surfaces: ring buffer limits, counters, audit
 * entries, label cleaning, address anonymisation, JSONL file and rotation.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const { MAX_CAPACITY, anonymizeAddress, cleanLabel, createCallLog } = loadTsModule(
  path.join(ROOT, 'src', 'server', 'call-log.ts')
);

const dirs = [];
function tempFile(name = 'calls.jsonl') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-calls-'));
  dirs.push(dir);
  return path.join(dir, name);
}
test.after(() => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

const call = (overrides = {}) => ({ surface: 'api', name: 'listProviders', status: 200, ok: true, durationMs: 3, ...overrides });

test('record: builds a call entry with the time and rounded duration', () => {
  const log = createCallLog();
  const entry = log.record(call({ durationMs: 2.6, client: 'curl/8', token: 'ci', ip: 'abcd', time: '2026-12-09T10:00:00.000Z' }));
  assert.deepEqual(entry, {
    kind: 'call',
    time: '2026-12-09T10:00:00.000Z',
    surface: 'api',
    name: 'listProviders',
    client: 'curl/8',
    token: 'ci',
    ip: 'abcd',
    status: 200,
    ok: true,
    durationMs: 3,
  });
  assert.match(log.record(call()).time, /^\d{4}-\d\d-\d\dT/);
});

test('record: optional fields are omitted, names and labels cleaned', () => {
  const log = createCallLog();
  const entry = log.record(call({ name: 'a\nb', client: '\u0000 ', token: '', durationMs: -5 }));
  assert.equal(entry.name, 'a b');
  assert.equal('client' in entry, false);
  assert.equal('token' in entry, false);
  assert.equal('ip' in entry, false);
  assert.equal(entry.durationMs, 0);
  assert.equal(log.record(call({ name: '' })).name, 'unknown');
  assert.equal(log.record(call({ name: 'n'.repeat(100) })).name.length, 64);
  assert.equal(log.record(call({ token: 't'.repeat(100) })).token.length, 40);
});

test('cleanLabel keeps one short line', () => {
  assert.equal(cleanLabel('  Claude Code\r\n1.0 '), 'Claude Code 1.0');
  assert.equal(cleanLabel('x'.repeat(100)).length, 80);
  assert.equal(cleanLabel('x'.repeat(100), 10), 'x'.repeat(10));
  assert.equal(cleanLabel(''), undefined);
  assert.equal(cleanLabel(null), undefined);
  assert.equal(cleanLabel('\u0007'), undefined);
});

test('recent: newest first, bounded by the capacity', () => {
  const log = createCallLog({ capacity: 3 });
  for (let index = 1; index <= 5; index += 1) log.record(call({ name: `n${index}` }));
  assert.deepEqual(log.recent().map((entry) => entry.name), ['n5', 'n4', 'n3']);
  assert.deepEqual(log.recent(2).map((entry) => entry.name), ['n5', 'n4']);
  assert.equal(log.capacity(), 3);
});

test('capacity: at least 1, at most MAX_CAPACITY', () => {
  assert.equal(createCallLog({ capacity: 0 }).capacity(), 1);
  assert.equal(createCallLog({ capacity: 10 ** 9 }).capacity(), MAX_CAPACITY);
  assert.equal(createCallLog().capacity(), 200);
});

test('counters: per surface and name, with errors, refusals and limits', () => {
  const log = createCallLog({ capacity: 1 });
  log.record(call({ durationMs: 10, time: '2026-12-09T10:00:00.000Z' }));
  log.record(call({ status: 401, ok: false, durationMs: 1 }));
  log.record(call({ status: 403, ok: false, durationMs: 1 }));
  log.record(call({ status: 429, ok: false, durationMs: 1, time: '2026-12-09T11:00:00.000Z' }));
  log.record(call({ surface: 'mcp', name: 'get_resource' }));
  const [api, mcp] = log.counters();
  assert.deepEqual(api, {
    surface: 'api',
    name: 'listProviders',
    calls: 4,
    errors: 3,
    denied: 2,
    limited: 1,
    totalDurationMs: 13,
    lastAt: '2026-12-09T11:00:00.000Z',
  });
  assert.equal(mcp.name, 'get_resource');
  assert.equal(log.recent().length, 1, 'counters survive the ring buffer');
});

test('counters: sorted by surface, then by calls', () => {
  const log = createCallLog();
  log.record(call({ surface: 'mcp', name: 'a' }));
  log.record(call({ surface: 'api', name: 'x' }));
  log.record(call({ surface: 'api', name: 'y' }));
  log.record(call({ surface: 'api', name: 'y' }));
  assert.deepEqual(log.counters().map((c) => `${c.surface}:${c.name}`), ['api:y', 'api:x', 'mcp:a']);
});

test('audit: settings changes go to the buffer, not to the counters', () => {
  const log = createCallLog();
  const entry = log.audit('update', [{ key: 'api.enabled', from: false, to: true }], 'ip1');
  assert.equal(entry.kind, 'settings');
  assert.equal(entry.action, 'update');
  assert.equal(entry.ip, 'ip1');
  assert.deepEqual(log.recent()[0], entry);
  assert.deepEqual(log.counters(), []);
  assert.equal('ip' in log.audit('reset', []), false);
});

test('anonymizeAddress: short salted hash, stable for one salt', () => {
  const a = anonymizeAddress('203.0.113.7', 'salt');
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.equal(anonymizeAddress('203.0.113.7', 'salt'), a);
  assert.notEqual(anonymizeAddress('203.0.113.8', 'salt'), a);
  assert.notEqual(anonymizeAddress('203.0.113.7', 'other'), a);
  assert.match(anonymizeAddress('203.0.113.7'), /^[0-9a-f]{16}$/, 'the process salt is used by default');
});

test('file: every entry is appended as one JSON line', async () => {
  const file = tempFile();
  const log = createCallLog({ file });
  log.record(call({ name: 'one' }));
  log.audit('update', [{ key: 'mcp.enabled', from: true, to: false }]);
  log.record(call({ name: 'two' }));
  await log.flush();
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((line) => line.name ?? line.action), ['one', 'update', 'two']);
  assert.equal(log.file(), file);
});

test('file: rotated to .1 beyond the size limit, the previous backup replaced', async () => {
  const file = tempFile();
  const log = createCallLog({ file, maxFileBytes: 300, rotationCheckEvery: 1 });
  for (let index = 0; index < 20; index += 1) log.record(call({ name: `call-${index}` }));
  await log.flush();
  assert.ok(fs.existsSync(`${file}.1`), 'a backup exists');
  assert.ok(fs.statSync(file).size <= 300 + 200, 'the live file restarted');
  assert.ok(!fs.existsSync(`${file}.2`), 'only one backup is kept');
  const all = [...fs.readFileSync(`${file}.1`, 'utf8').split('\n'), ...fs.readFileSync(file, 'utf8').split('\n')].filter(Boolean);
  assert.equal(JSON.parse(all.at(-1)).name, 'call-19', 'the newest entry is in the live file');
});

test('file: the size is only checked every N appends', async () => {
  const file = tempFile();
  const log = createCallLog({ file, maxFileBytes: 10, rotationCheckEvery: 100 });
  for (let index = 0; index < 50; index += 1) log.record(call());
  await log.flush();
  assert.equal(fs.existsSync(`${file}.1`), false, 'checked on the first append only, when the file was empty');
});

test('file: a write failure keeps the memory log working', async () => {
  const file = tempFile();
  fs.mkdirSync(file); // a directory where the file should be
  const log = createCallLog({ file });
  log.record(call());
  await log.flush();
  assert.equal(log.recent().length, 1);
});

test('without a file, nothing is written and flush resolves', async () => {
  const log = createCallLog();
  log.record(call());
  await log.flush();
  assert.equal(log.file(), undefined);
  assert.match(log.startedAt(), /^\d{4}-/);
});
