/* tests/tokens.test.mjs
 *
 * API tokens: parsing of API_TOKENS, hashing, constant-time lookup, and the
 * store of admin-created tokens (creation, verification, revocation,
 * persistence in DATA_DIR, corrupt files). Only hashes may ever be stored.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const {
  TOKEN_PREFIX,
  MAX_TOKENS,
  MIN_SECRET_LENGTH,
  createTokenStore,
  generateSecret,
  hashSecret,
  matchToken,
  parseEnvTokens,
} = loadTsModule(path.join(ROOT, 'src', 'server', 'tokens.ts'));

const SECRET_A = 'a'.repeat(MIN_SECRET_LENGTH);
const SECRET_B = 'b-secret-value-1234567890';

const dirs = [];
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-tokens-'));
  dirs.push(dir);
  return dir;
}
test.after(() => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

test('hashSecret is the hexadecimal SHA-256 of the secret', () => {
  assert.equal(hashSecret('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('generated secrets carry the prefix, are long and unique', () => {
  const secrets = new Set(Array.from({ length: 50 }, () => generateSecret()));
  assert.equal(secrets.size, 50);
  for (const secret of secrets) {
    assert.ok(secret.startsWith(TOKEN_PREFIX));
    assert.match(secret.slice(TOKEN_PREFIX.length), /^[A-Za-z0-9_-]{43}$/, '32 bytes in base64url');
  }
});

test('API_TOKENS: name:secret pairs are hashed at once', () => {
  const { tokens, ignored } = parseEnvTokens(` ci:${SECRET_A} , agent.1:${SECRET_B} `);
  assert.deepEqual(ignored, []);
  assert.deepEqual(
    tokens.map(({ name, source, hash }) => ({ name, source, hash })),
    [
      { name: 'ci', source: 'env', hash: hashSecret(SECRET_A) },
      { name: 'agent.1', source: 'env', hash: hashSecret(SECRET_B) },
    ]
  );
  assert.ok(!JSON.stringify(tokens).includes(SECRET_A), 'the secret itself is not kept');
});

test('API_TOKENS: name:sha256:<hex> gives the hash directly', () => {
  const hash = hashSecret(SECRET_B);
  const { tokens, ignored } = parseEnvTokens(`ops:sha256:${hash.toUpperCase()}`);
  assert.deepEqual(ignored, []);
  assert.equal(tokens[0].hash, hash);
});

test('API_TOKENS: invalid entries are ignored and reported by name or position only', () => {
  const { tokens, ignored } = parseEnvTokens(
    [
      `ok:${SECRET_A}`,
      'short:tooshort',
      `bad name:${SECRET_B}`,
      'nosecret',
      `ok:${SECRET_B}`, // duplicate name
      `other:${SECRET_A}`, // duplicate secret
      'hashy:sha256:1234',
      `spaced:${SECRET_A} x`,
    ].join(',')
  );
  assert.deepEqual(tokens.map((token) => token.name), ['ok']);
  assert.deepEqual(ignored, ['short', '#3', '#4', 'ok', 'other', 'hashy', 'spaced']);
  assert.ok(!ignored.join().includes('tooshort'), 'no secret in the report');
});

test('API_TOKENS: empty or missing gives no token', () => {
  assert.deepEqual(parseEnvTokens(undefined), { tokens: [], ignored: [] });
  assert.deepEqual(parseEnvTokens(' , ,'), { tokens: [], ignored: [] });
});

test('matchToken finds the record of a secret and nothing else', () => {
  const records = [
    { name: 'a', hash: hashSecret(SECRET_A) },
    { name: 'b', hash: hashSecret(SECRET_B) },
  ];
  assert.equal(matchToken(SECRET_B, records)?.name, 'b');
  assert.equal(matchToken(SECRET_A, records)?.name, 'a');
  assert.equal(matchToken('wrong', records), undefined);
  assert.equal(matchToken('', records), undefined);
  assert.equal(matchToken(undefined, records), undefined);
  assert.equal(matchToken(hashSecret(SECRET_A), records), undefined, 'the hash is not a valid secret');
  assert.equal(matchToken(SECRET_A, [{ name: 'broken', hash: 'zz' }]), undefined, 'malformed hashes never match');
});

test('store: create returns the secret once and keeps only its hash', () => {
  const store = createTokenStore({ now: () => new Date('2026-12-09T10:00:00Z') });
  const result = store.create('ci-bot');
  assert.equal(result.ok, true);
  assert.ok(result.secret.startsWith(TOKEN_PREFIX));
  assert.deepEqual(result.token, {
    name: 'ci-bot',
    source: 'admin',
    prefix: result.secret.slice(0, TOKEN_PREFIX.length + 4),
    createdAt: '2026-12-09T10:00:00.000Z',
  });
  const listed = JSON.stringify(store.list());
  assert.ok(!listed.includes(result.secret), 'the list never holds the secret');
  assert.ok(!listed.includes(hashSecret(result.secret)), 'nor the hash');
});

test('store: verify accepts a created token and records its last use', () => {
  let clock = new Date('2026-12-09T10:00:00Z');
  const store = createTokenStore({ now: () => clock });
  const { secret } = store.create('agent');
  clock = new Date('2026-12-09T11:30:00Z');
  const token = store.verify(secret);
  assert.equal(token.name, 'agent');
  assert.equal(token.lastUsedAt, '2026-12-09T11:30:00.000Z');
  assert.equal(store.list()[0].lastUsedAt, '2026-12-09T11:30:00.000Z');
  assert.equal(store.verify(`${secret}x`), undefined);
  assert.equal(store.verify(undefined), undefined);
});

test('store: environment tokens are listed first and verified too', () => {
  const store = createTokenStore({ envTokens: `ci:${SECRET_A}` });
  store.create('admin-one');
  assert.deepEqual(
    store.list().map((token) => [token.name, token.source]),
    [
      ['ci', 'env'],
      ['admin-one', 'admin'],
    ]
  );
  assert.equal(store.verify(SECRET_A).name, 'ci');
  assert.equal(store.count(), 2);
});

test('store: names must be valid and unique across both sources', () => {
  const store = createTokenStore({ envTokens: `ci:${SECRET_A}` });
  assert.deepEqual(store.create('bad name'), { ok: false, error: 'invalid-name' });
  assert.deepEqual(store.create(''), { ok: false, error: 'invalid-name' });
  assert.deepEqual(store.create(42), { ok: false, error: 'invalid-name' });
  assert.deepEqual(store.create('x'.repeat(41)), { ok: false, error: 'invalid-name' });
  assert.deepEqual(store.create('ci'), { ok: false, error: 'duplicate' });
  assert.equal(store.create('new').ok, true);
  assert.deepEqual(store.create('new'), { ok: false, error: 'duplicate' });
});

test('store: the number of created tokens is capped', () => {
  const store = createTokenStore();
  for (let index = 0; index < MAX_TOKENS; index += 1) assert.equal(store.create(`t${index}`).ok, true);
  assert.deepEqual(store.create('one-more'), { ok: false, error: 'limit' });
});

test('store: revoke stops a token at once', () => {
  const store = createTokenStore();
  const { secret } = store.create('temp');
  assert.ok(store.verify(secret));
  const result = store.revoke('temp');
  assert.equal(result.ok, true);
  assert.equal(result.token.name, 'temp');
  assert.equal(store.verify(secret), undefined);
  assert.deepEqual(store.list(), []);
  assert.deepEqual(store.revoke('temp'), { ok: false, error: 'not-found' });
});

test('store: environment tokens cannot be revoked from the admin', () => {
  const store = createTokenStore({ envTokens: `ci:${SECRET_A}` });
  assert.deepEqual(store.revoke('ci'), { ok: false, error: 'env-token' });
  assert.ok(store.verify(SECRET_A));
});

test('store: created tokens persist in DATA_DIR as hashes only', () => {
  const dir = tempDir();
  const first = createTokenStore({ dataDir: dir });
  const { secret } = first.create('kept');
  const file = path.join(dir, 'tokens.json');
  const content = fs.readFileSync(file, 'utf8');
  assert.ok(!content.includes(secret), 'tokens.json never holds a secret');
  assert.ok(content.includes(hashSecret(secret)));
  assert.equal(JSON.parse(content).version, 1);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'readable by the server user only');
  }

  const second = createTokenStore({ dataDir: dir });
  assert.equal(second.verify(secret)?.name, 'kept');
  assert.deepEqual(second.status(), { file, persistent: true, ignored: [] });

  second.revoke('kept');
  const third = createTokenStore({ dataDir: dir });
  assert.equal(third.verify(secret), undefined);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).tokens, []);
});

test('store: a corrupt tokens.json is ignored, reported, then replaced', () => {
  const dir = tempDir();
  const file = path.join(dir, 'tokens.json');
  fs.writeFileSync(file, '{ not json');
  const store = createTokenStore({ dataDir: dir, envTokens: `ci:${SECRET_A}` });
  assert.match(store.status().error, /^tokens\.json ignored/);
  assert.ok(store.verify(SECRET_A), 'environment tokens still work');
  store.create('fresh');
  assert.equal(store.status().error, undefined);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).tokens[0].name, 'fresh');
});

test('store: invalid entries of tokens.json are dropped one by one', () => {
  const dir = tempDir();
  fs.writeFileSync(
    path.join(dir, 'tokens.json'),
    JSON.stringify({
      version: 1,
      tokens: [
        { name: 'good', hash: hashSecret(SECRET_B), createdAt: '2026-01-01T00:00:00.000Z' },
        { name: 'bad name', hash: hashSecret('x'.repeat(20)) },
        { name: 'nohash' },
        { name: 'shadow', hash: hashSecret('y'.repeat(20)) },
        { name: 'short', hash: 'abcd' },
      ],
    })
  );
  const store = createTokenStore({ dataDir: dir, envTokens: `shadow:${SECRET_A}` });
  assert.deepEqual(
    store.list().map((token) => `${token.source}:${token.name}`),
    ['env:shadow', 'admin:good']
  );
  assert.equal(store.verify('y'.repeat(20)), undefined, 'an env token name cannot be shadowed by the file');
  assert.equal(store.status().error, undefined);
});

test('store: tokens.json without a tokens array is refused', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'tokens.json'), '{"version":1}');
  assert.match(createTokenStore({ dataDir: dir }).status().error, /no tokens array/);
});

test('store: without DATA_DIR the tokens live in memory', () => {
  const store = createTokenStore();
  assert.deepEqual(store.status(), { persistent: false, ignored: [] });
  assert.equal(store.create('mem').ok, true);
});

test('store: the status lists the ignored API_TOKENS entries', () => {
  const store = createTokenStore({ envTokens: 'weak:short' });
  assert.deepEqual(store.status().ignored, ['weak']);
});

test('store: a write failure leaves the tokens unchanged', () => {
  const dir = tempDir();
  const store = createTokenStore({ dataDir: dir });
  const { secret } = store.create('first');
  // A directory where the file should be makes the rename fail.
  fs.rmSync(path.join(dir, 'tokens.json'));
  fs.mkdirSync(path.join(dir, 'tokens.json'));
  assert.deepEqual(store.create('second'), { ok: false, error: 'write-failed' });
  assert.deepEqual(store.revoke('first'), { ok: false, error: 'write-failed' });
  assert.ok(store.verify(secret), 'the revocation did not happen');
  assert.deepEqual(store.list().map((token) => token.name), ['first']);
});

test('store: custom generator and clock are used', () => {
  const store = createTokenStore({ generate: () => `${TOKEN_PREFIX}fixed-secret-for-tests`, now: () => new Date(0) });
  const result = store.create('fixed');
  assert.equal(result.secret, `${TOKEN_PREFIX}fixed-secret-for-tests`);
  assert.equal(result.token.createdAt, '1970-01-01T00:00:00.000Z');
});
