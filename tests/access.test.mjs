/* tests/access.test.mjs
 *
 * Protection shared by the MCP server and the REST API: access modes, Bearer
 * tokens, origin check, client address, rate limiter windows and the shape
 * of refused answers. Pure functions with injected settings, tokens and clock.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

delete process.env.DATA_DIR;
delete process.env.CLIENT_IP_HEADER;
delete process.env.CHAT_CLIENT_IP_HEADER;
delete process.env.NEXT_PUBLIC_SITE_URL;

const access = loadTsModule(path.join(ROOT, 'src', 'server', 'access.ts'));
const { createTokenStore } = loadTsModule(path.join(ROOT, 'src', 'server', 'tokens.ts'));
const { createCallLog } = loadTsModule(path.join(ROOT, 'src', 'server', 'call-log.ts'));
const { settingsStore } = loadTsModule(path.join(ROOT, 'src', 'server', 'settings.ts'));
const { resetProcessSingleton } = loadTsModule(path.join(ROOT, 'src', 'server', 'singleton.ts'));
const {
  accessMode,
  bearerToken,
  checkAccess,
  createRateLimiter,
  deniedResponse,
  errorResponse,
  jsonResponse,
  protect,
  requestAddress,
  trustedIpHeader,
  userAgent,
} = access;

const URL_ = 'http://localhost:3000/api/v1/providers';
const SECRET = 'secret-of-the-ci-token';
const MINUTE = 60_000;
const DAY = 86_400_000;

function request(headers = {}) {
  return new Request(URL_, { headers });
}

function surface(overrides = {}) {
  return { enabled: true, access: 'public', rateLimit: { perMinute: 100, perDay: 1000 }, ...overrides };
}

function options(overrides = {}) {
  return {
    settings: surface(),
    tokens: createTokenStore({ envTokens: `ci:${SECRET}` }),
    limiter: createRateLimiter(),
    surface: 'api',
    ...overrides,
  };
}

test('bearerToken reads "Authorization: Bearer <token>" only', () => {
  assert.equal(bearerToken(request({ authorization: `Bearer ${SECRET}` })), SECRET);
  assert.equal(bearerToken(request({ authorization: `bearer   ${SECRET}  ` })), SECRET);
  assert.equal(bearerToken(request({ authorization: `Basic ${SECRET}` })), undefined);
  assert.equal(bearerToken(request({ authorization: 'Bearer a b' })), undefined);
  assert.equal(bearerToken(request({ authorization: 'Bearer' })), undefined);
  assert.equal(bearerToken(request()), undefined);
});

test('accessMode: the switch wins over the access setting', () => {
  assert.equal(accessMode({ enabled: false, access: 'token' }), 'off');
  assert.equal(accessMode({ enabled: true, access: 'token' }), 'token');
  assert.equal(accessMode({ enabled: true, access: 'public' }), 'public');
});

test('off: 404 whatever the token', () => {
  const result = checkAccess(request({ authorization: `Bearer ${SECRET}` }), options({ settings: surface({ enabled: false }) }));
  assert.equal(result.allowed, false);
  assert.equal(result.status, 404);
  assert.equal(result.error, 'not_found');
});

test('public: anyone goes through, a valid token names the caller', () => {
  const anonymous = checkAccess(request(), options());
  assert.equal(anonymous.allowed, true);
  assert.equal(anonymous.mode, 'public');
  assert.equal(anonymous.token, undefined);

  const named = checkAccess(request({ authorization: `Bearer ${SECRET}` }), options());
  assert.equal(named.token, 'ci');
});

test('public: an unknown token is ignored, not refused', () => {
  const result = checkAccess(request({ authorization: 'Bearer nope' }), options());
  assert.equal(result.allowed, true);
  assert.equal(result.token, undefined);
});

test('token: a missing or unknown token gets 401', () => {
  const settings = surface({ access: 'token' });
  for (const headers of [{}, { authorization: 'Bearer wrong-token' }, { authorization: SECRET }]) {
    const result = checkAccess(request(headers), options({ settings }));
    assert.equal(result.allowed, false);
    assert.equal(result.status, 401);
    assert.equal(result.error, 'unauthorized');
  }
});

test('token: a valid token goes through and is named', () => {
  const result = checkAccess(request({ authorization: `Bearer ${SECRET}` }), options({ settings: surface({ access: 'token' }) }));
  assert.equal(result.allowed, true);
  assert.equal(result.mode, 'token');
  assert.equal(result.token, 'ci');
});

test('token: a revoked token is refused at once', () => {
  const tokens = createTokenStore();
  const { secret } = tokens.create('temp');
  const opts = options({ settings: surface({ access: 'token' }), tokens });
  assert.equal(checkAccess(request({ authorization: `Bearer ${secret}` }), opts).allowed, true);
  tokens.revoke('temp');
  assert.equal(checkAccess(request({ authorization: `Bearer ${secret}` }), opts).status, 401);
});

test('token: requireToken false lets public documents through', () => {
  const result = checkAccess(request(), options({ settings: surface({ access: 'token' }), requireToken: false }));
  assert.equal(result.allowed, true);
});

test('origin: checked only when asked, before the token', () => {
  const evil = request({ origin: 'https://evil.example' });
  assert.equal(checkAccess(evil, options()).allowed, true);
  const refused = checkAccess(evil, options({ checkOrigin: true, settings: surface({ access: 'token' }) }));
  assert.equal(refused.status, 403);
  assert.equal(refused.error, 'forbidden_origin');
  assert.equal(checkAccess(request({ origin: 'http://localhost:3000' }), options({ checkOrigin: true })).allowed, true);
});

test('rate limit: per anonymous address, then 429 with Retry-After', () => {
  const opts = options({ settings: surface({ rateLimit: { perMinute: 2, perDay: 100 } }) });
  const from = (address) => request({ 'x-forwarded-for': address });
  assert.equal(checkAccess(from('10.0.0.1'), opts).allowed, true);
  assert.equal(checkAccess(from('10.0.0.1'), opts).allowed, true);
  const limited = checkAccess(from('10.0.0.1'), opts);
  assert.equal(limited.status, 429);
  assert.equal(limited.error, 'rate_limited');
  assert.ok(limited.retryAfterSeconds > 0 && limited.retryAfterSeconds <= 60);
  assert.equal(checkAccess(from('10.0.0.2'), opts).allowed, true, 'another address has its own budget');
});

test('rate limit: a token has its own budget, whatever the address', () => {
  const opts = options({ settings: surface({ rateLimit: { perMinute: 1, perDay: 100 } }) });
  const auth = { authorization: `Bearer ${SECRET}` };
  assert.equal(checkAccess(request({ ...auth, 'x-forwarded-for': '1.1.1.1' }), opts).allowed, true);
  assert.equal(checkAccess(request({ ...auth, 'x-forwarded-for': '2.2.2.2' }), opts).status, 429);
  assert.equal(checkAccess(request({ 'x-forwarded-for': '1.1.1.1' }), opts).allowed, true, 'anonymous budget untouched');
});

test('refused answers never echo the token value', () => {
  const result = checkAccess(request({ authorization: 'Bearer leaked-value' }), options({ settings: surface({ access: 'token' }) }));
  assert.ok(!JSON.stringify(result).includes('leaked-value'));
});

test('rate limiter: minute window resets after 60 s', () => {
  let now = 0;
  const limiter = createRateLimiter(() => now);
  const limits = { perMinute: 2, perDay: 100 };
  assert.equal(limiter.consume('api', 'c', limits).allowed, true);
  assert.equal(limiter.consume('api', 'c', limits).allowed, true);
  const refused = limiter.consume('api', 'c', limits);
  assert.equal(refused.allowed, false);
  assert.equal(refused.retryAfterSeconds, 60);
  now = 30_000;
  assert.equal(limiter.consume('api', 'c', limits).retryAfterSeconds, 30);
  now = MINUTE;
  assert.equal(limiter.consume('api', 'c', limits).allowed, true);
});

test('rate limiter: the day window outlasts the minute window', () => {
  let now = 0;
  const limiter = createRateLimiter(() => now);
  const limits = { perMinute: 10, perDay: 3 };
  for (let index = 0; index < 3; index += 1) {
    now = index * MINUTE;
    assert.equal(limiter.consume('api', 'c', limits).allowed, true);
  }
  now = 5 * MINUTE;
  const refused = limiter.consume('api', 'c', limits);
  assert.equal(refused.allowed, false);
  assert.equal(refused.retryAfterSeconds, (DAY - 5 * MINUTE) / 1000);
  now = DAY;
  assert.equal(limiter.consume('api', 'c', limits).allowed, true);
});

test('rate limiter: surfaces are counted separately', () => {
  const limiter = createRateLimiter(() => 0);
  const limits = { perMinute: 1, perDay: 10 };
  assert.equal(limiter.consume('api', 'c', limits).allowed, true);
  assert.equal(limiter.consume('mcp', 'c', limits).allowed, true);
  assert.equal(limiter.consume('api', 'c', limits).allowed, false);
});

test('rate limiter: changing the limits starts the counters again', () => {
  const limiter = createRateLimiter(() => 0);
  assert.equal(limiter.consume('api', 'c', { perMinute: 1, perDay: 10 }).allowed, true);
  assert.equal(limiter.consume('api', 'c', { perMinute: 1, perDay: 10 }).allowed, false);
  assert.equal(limiter.consume('api', 'c', { perMinute: 2, perDay: 10 }).allowed, true);
});

test('client address: trusted header first, last x-forwarded-for otherwise', () => {
  const req = request({ 'x-forwarded-for': 'spoofed, 10.0.0.9', 'cf-connecting-ip': '192.0.2.4' });
  assert.equal(requestAddress(req, undefined), '10.0.0.9');
  assert.equal(requestAddress(req, 'cf-connecting-ip'), '192.0.2.4');
  assert.equal(requestAddress(request(), undefined), 'unknown');
});

test('trusted header: CLIENT_IP_HEADER, then the older CHAT_CLIENT_IP_HEADER', () => {
  process.env.CHAT_CLIENT_IP_HEADER = 'x-real-ip';
  assert.equal(trustedIpHeader(), 'x-real-ip');
  process.env.CLIENT_IP_HEADER = ' cf-connecting-ip ';
  assert.equal(trustedIpHeader(), 'cf-connecting-ip');
  delete process.env.CLIENT_IP_HEADER;
  delete process.env.CHAT_CLIENT_IP_HEADER;
  assert.equal(trustedIpHeader(), undefined);
});

test('the client name is the User-Agent on one short line', () => {
  assert.equal(userAgent(request({ 'user-agent': 'curl/8.0' })), 'curl/8.0');
  assert.equal(userAgent(request({ 'user-agent': 'x'.repeat(200) })).length, 80);
  assert.equal(userAgent(request()), undefined);
});

test('addresses are anonymised in the access result', () => {
  const result = checkAccess(request({ 'x-forwarded-for': '203.0.113.7' }), options());
  assert.match(result.ip, /^[0-9a-f]{16}$/);
  assert.ok(!JSON.stringify(result).includes('203.0.113.7'));
});

test('deniedResponse: JSON error, Retry-After on 429, WWW-Authenticate on 401', async () => {
  const limited = deniedResponse({ allowed: false, status: 429, error: 'rate_limited', message: 'slow down', retryAfterSeconds: 12, ip: 'x' });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '12');
  assert.deepEqual(await limited.json(), { error: { code: 'rate_limited', message: 'slow down' } });

  const unauthorized = deniedResponse({ allowed: false, status: 401, error: 'unauthorized', message: 'token', ip: 'x' });
  assert.match(unauthorized.headers.get('www-authenticate'), /^Bearer /);
  assert.equal(unauthorized.headers.get('cache-control'), 'no-store');
});

test('errorResponse and jsonResponse are JSON and never cached', async () => {
  const error = errorResponse(400, 'invalid_request', 'bad', { 'x-extra': '1' });
  assert.equal(error.status, 400);
  assert.equal(error.headers.get('x-extra'), '1');
  assert.match(error.headers.get('content-type'), /^application\/json/);
  const ok = jsonResponse({ a: 1 });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await ok.json(), { a: 1 });
});

test('protect: uses the server settings and logs refusals except 404', async () => {
  resetProcessSingleton('settings');
  resetProcessSingleton('tokens');
  resetProcessSingleton('rate-limiter');
  const log = createCallLog();
  const store = settingsStore();

  store.update({ api: { enabled: false } });
  const off = protect(request(), 'api', { name: 'listProviders', log });
  assert.equal(off.allowed, false);
  assert.equal(off.response.status, 404);
  assert.equal(log.recent().length, 0, 'a disabled surface does not exist, nothing is logged');

  store.update({ api: { enabled: true, access: 'token' } });
  const refused = protect(request({ authorization: 'Bearer nope', 'user-agent': 'tester' }), 'api', { name: 'listProviders', log });
  assert.equal(refused.response.status, 401);
  const [entry] = log.recent();
  assert.equal(entry.surface, 'api');
  assert.equal(entry.name, 'listProviders');
  assert.equal(entry.status, 401);
  assert.equal(entry.ok, false);
  assert.equal(entry.client, 'tester');
  assert.ok(!JSON.stringify(entry).includes('nope'));

  store.update({ api: { access: 'public' } });
  assert.equal(protect(request(), 'api', { name: 'listProviders', log }).allowed, true);
  resetProcessSingleton('settings');
});
