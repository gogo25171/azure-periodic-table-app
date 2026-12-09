/* tests/settings.test.mjs
 *
 * Runtime settings store: environment defaults, validated partial updates,
 * overrides pruned back to the defaults, persistence in DATA_DIR, corrupt or
 * outdated files, audit callback, and the DATA_DIR resolution rules.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

delete process.env.NEXT_PUBLIC_ENABLE_MCP;

const {
  createSettingsStore,
  diffSettings,
  flatten,
  mergeDeep,
  pickKnown,
  settingsDefaults,
} = loadTsModule(path.join(ROOT, 'src', 'server', 'settings.ts'));
const { ensureWritable, resolveDataDir, writeFileAtomic } = loadTsModule(path.join(ROOT, 'src', 'server', 'data-dir.ts'));
const { publicSettings } = loadTsModule(path.join(ROOT, 'src', 'server', 'public-settings.ts'));
const { PUBLIC_SETTINGS_OFF, parsePublicSettings } = loadTsModule(path.join(ROOT, 'src', 'lib', 'public-settings.ts'));

const dirs = [];
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-settings-'));
  dirs.push(dir);
  return dir;
}
test.after(() => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

test('defaults: everything off but usage tracking, sane limits', () => {
  assert.deepEqual(settingsDefaults({}), {
    mcp: { enabled: false, access: 'public', rateLimit: { perMinute: 60, perDay: 5000 } },
    api: { enabled: false, access: 'public', rateLimit: { perMinute: 60, perDay: 5000 } },
    chat: { enabled: false, quota: { perMinute: 5, perDay: 20 } },
    usage: { enabled: true },
  });
});

test('defaults: read from the environment variables', () => {
  const settings = settingsDefaults({
    MCP_ENABLED: 'true',
    MCP_ACCESS: 'TOKEN',
    MCP_RATE_LIMIT_PER_MINUTE: '10',
    MCP_RATE_LIMIT_PER_DAY: '100',
    API_ENABLED: 'yes',
    API_ACCESS: 'token',
    API_RATE_LIMIT_PER_MINUTE: '7',
    API_RATE_LIMIT_PER_DAY: '70',
    CHAT_ENABLED: '1',
    CHAT_QUOTA_PER_MINUTE: '2',
    CHAT_QUOTA_PER_DAY: '9',
    USAGE_TRACKING_ENABLED: 'off',
  });
  assert.deepEqual(settings, {
    mcp: { enabled: true, access: 'token', rateLimit: { perMinute: 10, perDay: 100 } },
    api: { enabled: true, access: 'token', rateLimit: { perMinute: 7, perDay: 70 } },
    chat: { enabled: true, quota: { perMinute: 2, perDay: 9 } },
    usage: { enabled: false },
  });
});

test('defaults: invalid values fall back instead of breaking', () => {
  const settings = settingsDefaults({ MCP_ACCESS: 'secret', API_RATE_LIMIT_PER_MINUTE: '-3', API_RATE_LIMIT_PER_DAY: '1.5', MCP_ENABLED: 'maybe' });
  assert.equal(settings.mcp.access, 'public');
  assert.equal(settings.mcp.enabled, false);
  assert.equal(settings.api.rateLimit.perMinute, 60);
  assert.equal(settings.api.rateLimit.perDay, 5000);
});

test('defaults: NEXT_PUBLIC_ENABLE_MCP is the fallback of MCP_ENABLED', () => {
  assert.equal(settingsDefaults({ NEXT_PUBLIC_ENABLE_MCP: 'true' }).mcp.enabled, true);
  assert.equal(settingsDefaults({ NEXT_PUBLIC_ENABLE_MCP: 'true', MCP_ENABLED: 'false' }).mcp.enabled, false);
});

test('mergeDeep, flatten and pickKnown', () => {
  assert.deepEqual(mergeDeep({ a: { b: 1, c: 2 }, d: 3 }, { a: { b: 5, c: undefined } }), { a: { b: 5, c: 2 }, d: 3 });
  assert.deepEqual(mergeDeep({ a: 1 }, undefined), { a: 1 });
  assert.deepEqual(flatten({ a: { b: 1, c: { d: true } } }), { 'a.b': 1, 'a.c.d': true });
  assert.deepEqual(pickKnown({ a: { b: 1, x: 2 }, y: 3 }, { a: { b: 0 } }), { a: { b: 1 } });
});

test('diffSettings lists the changed keys with both values', () => {
  const before = settingsDefaults({});
  const after = mergeDeep(before, { api: { enabled: true, rateLimit: { perDay: 10 } } });
  assert.deepEqual(diffSettings(before, after), [
    { key: 'api.enabled', from: false, to: true },
    { key: 'api.rateLimit.perDay', from: 5000, to: 10 },
  ]);
  assert.deepEqual(diffSettings(before, before), []);
});

test('update: validated, applied and reported', () => {
  const changes = [];
  const store = createSettingsStore({ env: {}, onChange: (action, list, ip) => changes.push({ action, list, ip }) });
  const result = store.update({ api: { enabled: true, access: 'token' } }, 'ip-hash');
  assert.equal(result.ok, true);
  assert.equal(store.get().api.enabled, true);
  assert.equal(store.get().api.access, 'token');
  assert.deepEqual(result.changes.map((change) => change.key), ['api.enabled', 'api.access']);
  assert.deepEqual(changes, [{ action: 'update', list: result.changes, ip: 'ip-hash' }]);
  assert.deepEqual(store.overrides(), { api: { enabled: true, access: 'token' } });
});

test('update: a patch with nothing new reports no change and no audit entry', () => {
  let calls = 0;
  const store = createSettingsStore({ env: {}, onChange: () => (calls += 1) });
  const result = store.update({ mcp: { enabled: false } });
  assert.equal(result.ok, true);
  assert.deepEqual(result.changes, []);
  assert.equal(calls, 0);
});

test('update: unknown keys, wrong types and out-of-range limits are refused', () => {
  const store = createSettingsStore({ env: {} });
  for (const patch of [
    { api: { enabled: 'yes' } },
    { api: { access: 'open' } },
    { api: { rateLimit: { perMinute: 0 } } },
    { api: { rateLimit: { perMinute: 1.5 } } },
    { api: { rateLimit: { perDay: 10 ** 9 } } },
    { api: { secret: 'x' } },
    { other: true },
    'not an object',
    null,
  ]) {
    const result = store.update(patch);
    assert.equal(result.ok, false, JSON.stringify(patch));
    assert.equal(result.error, 'invalid');
    assert.ok(result.issues.length > 0);
  }
  assert.deepEqual(store.get(), settingsDefaults({}), 'nothing changed');
});

test('update: an empty patch is accepted', () => {
  const store = createSettingsStore({ env: {} });
  assert.equal(store.update({}).ok, true);
});

test('overrides equal to the default are pruned, so the setting follows the environment again', () => {
  const store = createSettingsStore({ env: {} });
  store.update({ api: { enabled: true, rateLimit: { perMinute: 5 } } });
  store.update({ api: { enabled: false } });
  assert.deepEqual(store.overrides(), { api: { rateLimit: { perMinute: 5 } } });
  store.update({ api: { rateLimit: { perMinute: 60 } } });
  assert.deepEqual(store.overrides(), {});
});

test('reset drops every override', () => {
  const changes = [];
  const store = createSettingsStore({ env: { API_ENABLED: 'true' }, onChange: (action, list) => changes.push(action) });
  store.update({ api: { enabled: false }, chat: { enabled: true } });
  const result = store.reset();
  assert.equal(result.ok, true);
  assert.deepEqual(store.get(), store.defaults());
  assert.equal(store.get().api.enabled, true);
  assert.deepEqual(changes, ['update', 'reset']);
});

test('without DATA_DIR the overrides stay in memory', () => {
  const store = createSettingsStore({ env: {} });
  store.update({ api: { enabled: true } });
  assert.deepEqual(store.status().persistent, false);
  assert.equal(store.status().file, undefined);
  assert.match(store.status().updatedAt, /^\d{4}-/);
});

test('persistence: overrides only, read back by the next store', () => {
  const dir = tempDir();
  const first = createSettingsStore({ env: {}, dataDir: dir });
  first.update({ mcp: { enabled: true, rateLimit: { perDay: 42 } } });
  const file = path.join(dir, 'settings.json');
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(stored.version, 1);
  assert.match(stored.updatedAt, /^\d{4}-/);
  assert.deepEqual(stored.mcp, { enabled: true, rateLimit: { perDay: 42 } });
  assert.equal(stored.api, undefined, 'untouched sections are not stored');

  const second = createSettingsStore({ env: {}, dataDir: dir });
  assert.equal(second.get().mcp.enabled, true);
  assert.equal(second.get().mcp.rateLimit.perDay, 42);
  assert.equal(second.get().mcp.rateLimit.perMinute, 60);
  assert.deepEqual(second.status(), { file, persistent: true, updatedAt: stored.updatedAt });
});

test('persistence: an untouched setting follows a changed environment', () => {
  const dir = tempDir();
  createSettingsStore({ env: {}, dataDir: dir }).update({ api: { enabled: true } });
  const store = createSettingsStore({ env: { API_RATE_LIMIT_PER_MINUTE: '3' }, dataDir: dir });
  assert.equal(store.get().api.enabled, true);
  assert.equal(store.get().api.rateLimit.perMinute, 3);
});

test('corrupt settings.json: ignored, reported, defaults apply, then replaced on save', () => {
  const dir = tempDir();
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, '{ broken');
  const store = createSettingsStore({ env: {}, dataDir: dir });
  assert.deepEqual(store.get(), settingsDefaults({}));
  assert.match(store.status().error, /^settings\.json ignored/);
  store.update({ chat: { enabled: true } });
  assert.equal(store.status().error, undefined);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).chat.enabled, true);
});

test('settings.json with invalid values is ignored as a whole', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ api: { enabled: true, access: 'everyone' } }));
  const store = createSettingsStore({ env: {}, dataDir: dir });
  assert.equal(store.get().api.enabled, false);
  assert.match(store.status().error, /api\.access/);
});

test('settings.json keys of a newer version are dropped, the rest applies', () => {
  const dir = tempDir();
  fs.writeFileSync(
    path.join(dir, 'settings.json'),
    JSON.stringify({ version: 2, updatedAt: 'x', api: { enabled: true, futureKey: 1 }, pricing: { cache: 3 } })
  );
  const store = createSettingsStore({ env: {}, dataDir: dir });
  assert.equal(store.get().api.enabled, true);
  assert.equal(store.status().error, undefined);
  assert.equal(store.status().updatedAt, 'x');
});

test('a refused DATA_DIR is reported and the store keeps working in memory', () => {
  const store = createSettingsStore({ env: {}, dataDirError: 'DATA_DIR must not be inside public/' });
  assert.equal(store.status().error, 'DATA_DIR must not be inside public/');
  assert.equal(store.update({ api: { enabled: true } }).ok, true);
});

test('a write failure is reported and the settings are unchanged', () => {
  const dir = tempDir();
  const store = createSettingsStore({ env: {}, dataDir: dir });
  fs.mkdirSync(path.join(dir, 'settings.json'));
  const result = store.update({ api: { enabled: true } });
  assert.deepEqual(result, { ok: false, error: 'write-failed' });
  assert.equal(store.get().api.enabled, false);
});

test('resolveDataDir: relative to the root, never inside public/', () => {
  const root = path.resolve('/srv/app');
  assert.deepEqual(resolveDataDir(undefined, root), {});
  assert.deepEqual(resolveDataDir('  ', root), {});
  assert.deepEqual(resolveDataDir('.data', root), { path: path.join(root, '.data') });
  assert.deepEqual(resolveDataDir('/var/lib/pt', root), { path: path.resolve('/var/lib/pt') });
  assert.deepEqual(resolveDataDir('../public-data', root), { path: path.resolve(root, '../public-data') });
  for (const inside of ['public', 'public/state', './public/../public/x']) {
    assert.match(resolveDataDir(inside, root).error, /public/);
  }
});

test('ensureWritable creates the directory', () => {
  const dir = path.join(tempDir(), 'nested', 'state');
  assert.equal(ensureWritable(dir), true);
  assert.ok(fs.statSync(dir).isDirectory());
  assert.equal(ensureWritable(undefined), false);
});

test('writeFileAtomic replaces the file and leaves no temporary file', () => {
  const dir = tempDir();
  const file = path.join(dir, 'state.json');
  writeFileAtomic(file, 'one');
  writeFileAtomic(file, 'two');
  assert.equal(fs.readFileSync(file, 'utf8'), 'two');
  assert.deepEqual(fs.readdirSync(dir), ['state.json']);
  fs.mkdirSync(path.join(dir, 'blocked'));
  assert.throws(() => writeFileAtomic(path.join(dir, 'blocked'), 'x'));
  assert.deepEqual(fs.readdirSync(dir).sort(), ['blocked', 'state.json'], 'the temporary file is removed on failure');
});

test('publicSettings: switches and modes only, the chat needs a key', () => {
  const settings = settingsDefaults({ MCP_ENABLED: 'true', MCP_ACCESS: 'token', CHAT_ENABLED: 'true' });
  delete process.env.OPENAI_API_KEY;
  const value = publicSettings(settings);
  assert.deepEqual(value.mcp, { enabled: true, access: 'token' });
  assert.equal(value.chat.enabled, false, 'no OpenAI key, no chat');
  assert.equal(value.usage.enabled, false, 'Umami is not configured in tests');
  assert.ok(!JSON.stringify(value).includes('rateLimit'), 'limits are not public');
  process.env.OPENAI_API_KEY = 'sk-test';
  assert.equal(publicSettings(settings).chat.enabled, true);
  assert.ok(!JSON.stringify(publicSettings(settings)).includes('sk-test'));
  delete process.env.OPENAI_API_KEY;
});

test('parsePublicSettings: strict reading, everything off otherwise', () => {
  assert.deepEqual(parsePublicSettings(null), PUBLIC_SETTINGS_OFF);
  assert.deepEqual(parsePublicSettings('x'), PUBLIC_SETTINGS_OFF);
  assert.deepEqual(parsePublicSettings({ mcp: { enabled: 'true', access: 'admin' } }), PUBLIC_SETTINGS_OFF);
  assert.deepEqual(
    parsePublicSettings({ mcp: { enabled: true, access: 'token' }, api: { enabled: true }, chat: { enabled: true }, usage: {} }),
    {
      mcp: { enabled: true, access: 'token' },
      api: { enabled: true, access: 'public' },
      chat: { enabled: true },
      usage: { enabled: false },
    }
  );
});
