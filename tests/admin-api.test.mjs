/* tests/admin-api.test.mjs
 *
 * Admin authentication and the admin route handlers (settings, tokens,
 * audit), called directly with Request objects, plus the public settings
 * route and the configuration warnings. Nothing here may leak a password,
 * a token secret or a token hash.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

delete process.env.DATA_DIR;
delete process.env.API_TOKENS;
delete process.env.NEXT_PUBLIC_ENABLE_MCP;
delete process.env.NEXT_PUBLIC_SITE_URL;
delete process.env.CLIENT_IP_HEADER;
delete process.env.CHAT_CLIENT_IP_HEADER;

const PASSWORD = 'correct horse battery staple';
process.env.ADMIN_PASSWORD = PASSWORD;

const load = (...parts) => loadTsModule(path.join(ROOT, 'src', ...parts));
const { ADMIN_RATE_LIMIT, MAX_ADMIN_BODY_BYTES, authorizeAdmin, passwordMatches } = load('server', 'admin-auth.ts');
const { createRateLimiter } = load('server', 'access.ts');
const { createCallLog, callLog } = load('server', 'call-log.ts');
const { configurationWarnings } = load('server', 'admin-status.ts');
const { settingsDefaults } = load('server', 'settings.ts');
const { hashSecret, tokenStore } = load('server', 'tokens.ts');
const { resetProcessSingleton } = load('server', 'singleton.ts');
const settingsRoute = load('app', 'api', 'admin', 'settings', 'route.ts');
const tokensRoute = load('app', 'api', 'admin', 'tokens', 'route.ts');
const auditRoute = load('app', 'api', 'admin', 'audit', 'route.ts');
const publicRoute = load('app', 'api', 'settings', 'public', 'route.ts');

function resetServer() {
  for (const key of ['settings', 'tokens', 'rate-limiter', 'call-log']) resetProcessSingleton(key);
}

let address = 0;
/** A JSON POST from a new address each time, so the admin rate limit does not interfere. */
function post(url, body, headers = {}) {
  address += 1;
  return new Request(`http://localhost:3000${url}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.1.${address >> 8}.${address & 255}`, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const deps = (overrides = {}) => ({ password: PASSWORD, limiter: createRateLimiter(), log: createCallLog(), ...overrides });

test('passwordMatches: exact match only, never with an empty expected value', () => {
  assert.equal(passwordMatches(PASSWORD, PASSWORD), true);
  assert.equal(passwordMatches(`${PASSWORD} `, PASSWORD), false);
  assert.equal(passwordMatches('', PASSWORD), false);
  assert.equal(passwordMatches('', ''), false);
  assert.equal(passwordMatches('é', 'é'), true);
});

test('authorizeAdmin: 404 without ADMIN_PASSWORD, and nothing logged', async () => {
  const log = createCallLog();
  const result = await authorizeAdmin(post('/api/admin/settings', { password: 'x' }), 'settings', deps({ password: undefined, log }));
  assert.equal(result.ok, false);
  assert.equal(result.response.status, 404);
  assert.equal(log.recent().length, 0);
  const empty = await authorizeAdmin(post('/api/admin/settings', { password: '' }), 'settings', deps({ password: '' }));
  assert.equal(empty.response.status, 404);
});

test('authorizeAdmin: 403 for a page of another site', async () => {
  const result = await authorizeAdmin(post('/api/admin/settings', { password: PASSWORD }, { origin: 'https://evil.example' }), 'settings', deps());
  assert.equal(result.response.status, 403);
});

test('authorizeAdmin: 415 unless the body is JSON', async () => {
  const request = new Request('http://localhost:3000/api/admin/settings', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `password=${PASSWORD}`,
  });
  assert.equal((await authorizeAdmin(request, 'settings', deps())).response.status, 415);
});

test('authorizeAdmin: 400 for a body that is not a JSON object', async () => {
  for (const body of ['not json', '[1,2]', 'null', '"text"']) {
    const result = await authorizeAdmin(post('/api/admin/settings', body), 'settings', deps());
    assert.equal(result.response.status, 400, body);
  }
});

test('authorizeAdmin: 413 for an oversized body', async () => {
  const big = JSON.stringify({ password: PASSWORD, pad: 'x'.repeat(MAX_ADMIN_BODY_BYTES) });
  assert.equal((await authorizeAdmin(post('/api/admin/settings', big), 'settings', deps())).response.status, 413);
  const declared = post('/api/admin/settings', { password: PASSWORD }, { 'content-length': String(MAX_ADMIN_BODY_BYTES + 1) });
  assert.equal((await authorizeAdmin(declared, 'settings', deps())).response.status, 413);
});

test('authorizeAdmin: 401 for a wrong password, logged without the password', async () => {
  const log = createCallLog();
  const result = await authorizeAdmin(post('/api/admin/settings', { password: 'guess-1234' }), 'settings', deps({ log }));
  assert.equal(result.response.status, 401);
  const [entry] = log.recent();
  assert.equal(entry.surface, 'admin');
  assert.equal(entry.name, 'settings');
  assert.equal(entry.status, 401);
  assert.ok(!JSON.stringify(log.recent()).includes('guess-1234'));
  assert.equal((await authorizeAdmin(post('/api/admin/settings', { password: 42 }), 'settings', deps())).response.status, 401);
});

test('authorizeAdmin: rate limited per address to slow down guessing', async () => {
  const limiter = createRateLimiter();
  const from = () =>
    new Request('http://localhost:3000/api/admin/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.1' },
      body: JSON.stringify({ password: 'wrong' }),
    });
  for (let index = 0; index < ADMIN_RATE_LIMIT.perMinute; index += 1) {
    assert.equal((await authorizeAdmin(from(), 'settings', deps({ limiter }))).response.status, 401);
  }
  const limited = await authorizeAdmin(from(), 'settings', deps({ limiter }));
  assert.equal(limited.response.status, 429);
  assert.ok(Number(limited.response.headers.get('retry-after')) > 0);
});

test('authorizeAdmin: success returns the body without the password', async () => {
  const result = await authorizeAdmin(post('/api/admin/settings', { password: PASSWORD, action: 'status' }), 'settings', deps());
  assert.equal(result.ok, true);
  assert.deepEqual(result.body, { action: 'status' });
  assert.match(result.ip, /^[0-9a-f]{16}$/);
});

test('settings route: status shows settings, tokens and warnings, no secret', async () => {
  resetServer();
  const response = await settingsRoute.POST(post('/api/admin/settings', { password: PASSWORD, action: 'status' }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const body = await response.json();
  assert.deepEqual(body.settings, settingsDefaults({}));
  assert.deepEqual(body.overrides, {});
  assert.equal(body.store.persistent, false);
  assert.ok(body.warnings.includes('no-data-dir'));
  assert.deepEqual(body.tokens.list, []);
  assert.ok(Array.isArray(body.log.recent));
  assert.ok(!JSON.stringify(body).includes(PASSWORD));
});

test('settings route: update applies at once and is audited', async () => {
  resetServer();
  const response = await settingsRoute.POST(
    post('/api/admin/settings', { password: PASSWORD, action: 'update', patch: { api: { enabled: true, rateLimit: { perMinute: 9 } } } })
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.settings.api.enabled, true);
  assert.deepEqual(body.changes.map((change) => change.key), ['api.enabled', 'api.rateLimit.perMinute']);
  const audit = callLog().recent().find((entry) => entry.kind === 'settings');
  assert.equal(audit.action, 'update');
  const logged = callLog().recent().find((entry) => entry.kind === 'call');
  assert.equal(logged.name, 'settings.update');
  assert.equal(logged.status, 200);
});

test('settings route: invalid patches answer 400 with the issues', async () => {
  resetServer();
  const response = await settingsRoute.POST(
    post('/api/admin/settings', { password: PASSWORD, action: 'update', patch: { api: { access: 'everyone' } } })
  );
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error.code, 'invalid_settings');
  assert.ok(body.error.issues.some((issue) => issue.startsWith('api.access')));
});

test('settings route: reset goes back to the environment defaults', async () => {
  resetServer();
  await settingsRoute.POST(post('/api/admin/settings', { password: PASSWORD, action: 'update', patch: { mcp: { enabled: true } } }));
  const response = await settingsRoute.POST(post('/api/admin/settings', { password: PASSWORD, action: 'reset' }));
  const body = await response.json();
  assert.equal(body.settings.mcp.enabled, false);
  assert.deepEqual(body.changes, [{ key: 'mcp.enabled', from: true, to: false }]);
});

test('settings route: unknown action is 400 and logged as invalid', async () => {
  resetServer();
  const response = await settingsRoute.POST(post('/api/admin/settings', { password: PASSWORD, action: 'drop' }));
  assert.equal(response.status, 400);
  assert.equal(callLog().recent()[0].name, 'settings.invalid');
});

test('settings route: wrong password is 401 and changes nothing', async () => {
  resetServer();
  const response = await settingsRoute.POST(post('/api/admin/settings', { password: 'nope', action: 'update', patch: { api: { enabled: true } } }));
  assert.equal(response.status, 401);
  const status = await (await settingsRoute.POST(post('/api/admin/settings', { password: PASSWORD, action: 'status' }))).json();
  assert.equal(status.settings.api.enabled, false);
});

test('tokens route: create shows the secret once, list never does', async () => {
  resetServer();
  const created = await tokensRoute.POST(post('/api/admin/tokens', { password: PASSWORD, action: 'create', name: 'ci' }));
  assert.equal(created.status, 200);
  assert.equal(created.headers.get('cache-control'), 'no-store');
  const { secret, token, tokens } = await created.json();
  assert.match(secret, /^cpt_/);
  assert.equal(token.name, 'ci');
  assert.equal(tokens.length, 1);
  assert.ok(tokenStore().verify(secret));

  const listed = await (await tokensRoute.POST(post('/api/admin/tokens', { password: PASSWORD, action: 'list' }))).json();
  const text = JSON.stringify(listed);
  assert.ok(!text.includes(secret));
  assert.ok(!text.includes(hashSecret(secret)));
  assert.equal(listed.tokens[0].name, 'ci');

  const status = JSON.stringify(await (await settingsRoute.POST(post('/api/admin/settings', { password: PASSWORD, action: 'status' }))).json());
  assert.ok(!status.includes(secret) && !status.includes(hashSecret(secret)), 'the status holds neither');
  assert.ok(!JSON.stringify(callLog().recent()).includes(secret), 'the log holds no secret');
  assert.ok(callLog().recent().some((entry) => entry.kind === 'settings' && entry.action === 'token-create'));
});

test('tokens route: duplicate and invalid names are refused', async () => {
  resetServer();
  await tokensRoute.POST(post('/api/admin/tokens', { password: PASSWORD, action: 'create', name: 'ci' }));
  const duplicate = await tokensRoute.POST(post('/api/admin/tokens', { password: PASSWORD, action: 'create', name: 'ci' }));
  assert.equal(duplicate.status, 409);
  assert.equal((await duplicate.json()).error.code, 'duplicate');
  const invalid = await tokensRoute.POST(post('/api/admin/tokens', { password: PASSWORD, action: 'create', name: 'a b' }));
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error.code, 'invalid_name');
});

test('tokens route: revoke stops the token, unknown names are 404', async () => {
  resetServer();
  const { secret } = await (await tokensRoute.POST(post('/api/admin/tokens', { password: PASSWORD, action: 'create', name: 'temp' }))).json();
  const revoked = await tokensRoute.POST(post('/api/admin/tokens', { password: PASSWORD, action: 'revoke', name: 'temp' }));
  assert.equal(revoked.status, 200);
  assert.deepEqual((await revoked.json()).tokens, []);
  assert.equal(tokenStore().verify(secret), undefined);
  const missing = await tokensRoute.POST(post('/api/admin/tokens', { password: PASSWORD, action: 'revoke', name: 'temp' }));
  assert.equal(missing.status, 404);
  assert.ok(callLog().recent().some((entry) => entry.kind === 'settings' && entry.action === 'token-revoke'));
});

test('tokens route: API_TOKENS tokens cannot be revoked here', async () => {
  resetServer();
  process.env.API_TOKENS = 'ops:an-environment-secret-123';
  const response = await tokensRoute.POST(post('/api/admin/tokens', { password: PASSWORD, action: 'revoke', name: 'ops' }));
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error.code, 'env_token');
  delete process.env.API_TOKENS;
  resetServer();
});

test('tokens route: unknown action and wrong password', async () => {
  resetServer();
  assert.equal((await tokensRoute.POST(post('/api/admin/tokens', { password: PASSWORD, action: 'export' }))).status, 400);
  assert.equal((await tokensRoute.POST(post('/api/admin/tokens', { password: 'x', action: 'list' }))).status, 401);
});

test('admin routes answer 404 once ADMIN_PASSWORD is removed', async () => {
  resetServer();
  delete process.env.ADMIN_PASSWORD;
  try {
    for (const [route, url] of [
      [settingsRoute, '/api/admin/settings'],
      [tokensRoute, '/api/admin/tokens'],
      [auditRoute, '/api/admin/audit'],
    ]) {
      const response = await route.POST(post(url, { password: PASSWORD, action: 'status' }));
      assert.equal(response.status, 404, url);
    }
    assert.equal((await auditRoute.GET()).status, 404);
  } finally {
    process.env.ADMIN_PASSWORD = PASSWORD;
  }
});

test('audit route: wrong password 401, right password the report', async () => {
  resetServer();
  assert.equal((await auditRoute.POST(post('/api/admin/audit', { password: 'nope' }))).status, 401);
  const response = await auditRoute.POST(post('/api/admin/audit', { password: PASSWORD }));
  assert.equal(response.status, 200);
  const report = await response.json();
  assert.ok(report.totals.resources > 0);
});

test('public settings route: switches only, no limit, token, path or secret', async () => {
  resetServer();
  process.env.API_TOKENS = 'ops:an-environment-secret-123';
  const response = publicRoute.GET();
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), ['api', 'chat', 'mcp', 'usage']);
  const text = JSON.stringify(body);
  for (const forbidden of ['rateLimit', 'ops', 'an-environment-secret', PASSWORD, 'DATA_DIR']) {
    assert.ok(!text.includes(forbidden), forbidden);
  }
  delete process.env.API_TOKENS;
  resetServer();
});

test('configurationWarnings: one code per problem', () => {
  const base = {
    settings: settingsDefaults({}),
    tokenCount: 0,
    dataDir: { path: '/data', writable: true },
    ignoredEnvTokens: 0,
    clientIpHeader: 'x-forwarded-for',
    adminPasswordLength: 32,
  };
  assert.deepEqual(configurationWarnings(base), []);
  assert.deepEqual(configurationWarnings({ ...base, dataDir: { writable: false } }), ['no-data-dir']);
  assert.deepEqual(configurationWarnings({ ...base, dataDir: { path: '/data', writable: false } }), ['data-dir-error']);
  assert.deepEqual(configurationWarnings({ ...base, dataDir: { error: 'inside public', writable: false } }), ['data-dir-error']);
  assert.deepEqual(configurationWarnings({ ...base, settingsError: 'settings.json ignored (x)' }), ['settings-file-error']);
  assert.deepEqual(configurationWarnings({ ...base, tokensError: 'tokens.json ignored (x)' }), ['tokens-file-error']);
  assert.deepEqual(configurationWarnings({ ...base, ignoredEnvTokens: 2 }), ['ignored-env-tokens']);
  assert.deepEqual(configurationWarnings({ ...base, adminPasswordLength: 6 }), ['weak-admin-password']);

  const tokenMode = settingsDefaults({ MCP_ENABLED: 'true', MCP_ACCESS: 'token', API_ENABLED: 'true', API_ACCESS: 'token' });
  assert.deepEqual(configurationWarnings({ ...base, settings: tokenMode }), [
    'mcp-token-mode-without-token',
    'api-token-mode-without-token',
  ]);
  assert.deepEqual(configurationWarnings({ ...base, settings: tokenMode, tokenCount: 1 }), []);
  assert.deepEqual(configurationWarnings({ ...base, settings: tokenMode, tokenCount: 1, clientIpHeader: undefined }), [
    'no-client-ip-header',
  ]);
  assert.deepEqual(configurationWarnings({ ...base, clientIpHeader: undefined }), [], 'nothing is rate limited while everything is off');
});
