/* tests/chat-quota.test.mjs
 *
 * The per-visitor quota of the AI chat (src/server/chat-quota.ts), driven by a
 * fake clock, then through the /api/generate handler with OpenAI stubbed out.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

// Read when the modules load, by the runtime settings of /api/generate.
process.env.CHAT_ENABLED = 'true';
process.env.OPENAI_API_KEY = 'sk-test';
process.env.CHAT_QUOTA_PER_MINUTE = '2';
process.env.CHAT_QUOTA_PER_DAY = '10';
process.env.NEXT_PUBLIC_LOG_LEVEL = 'silent';

const { MAX_TRACKED_CLIENTS, clientAddress, createQuota, quotaLimit, visitorKey } = loadTsModule(
  path.join(ROOT, 'src', 'server', 'chat-quota.ts')
);

function clock(start = 0) {
  let time = start;
  return { now: () => time, advance: (ms) => (time += ms) };
}

test('the per-minute limit refuses with the time left in the minute', () => {
  const fake = clock();
  const quota = createQuota({ perMinute: 2, perDay: 10 }, fake.now);
  assert.deepEqual(quota.consume('a'), { allowed: true, remaining: 1 });
  assert.deepEqual(quota.consume('a'), { allowed: true, remaining: 0 });
  fake.advance(20_000);
  assert.deepEqual(quota.consume('a'), { allowed: false, retryAfterSeconds: 40 });
  fake.advance(40_000);
  assert.equal(quota.consume('a').allowed, true);
});

test('visitors are counted separately', () => {
  const quota = createQuota({ perMinute: 1, perDay: 1 }, clock().now);
  assert.equal(quota.consume('a').allowed, true);
  assert.equal(quota.consume('b').allowed, true);
  assert.equal(quota.consume('a').allowed, false);
});

test('the daily limit outlasts the minute window', () => {
  const fake = clock();
  const quota = createQuota({ perMinute: 5, perDay: 3 }, fake.now);
  for (let i = 0; i < 3; i += 1) {
    assert.equal(quota.consume('a').allowed, true);
    fake.advance(61_000);
  }
  const refused = quota.consume('a');
  assert.equal(refused.allowed, false);
  assert.equal(refused.retryAfterSeconds, 86_400 - 183);
  fake.advance(86_400_000);
  assert.equal(quota.consume('a').allowed, true);
});

test('refused questions are not counted', () => {
  const fake = clock();
  const quota = createQuota({ perMinute: 1, perDay: 2 }, fake.now);
  quota.consume('a');
  quota.consume('a');
  quota.consume('a');
  fake.advance(60_000);
  assert.equal(quota.consume('a').allowed, true, 'the second daily question is still available');
});

test('visitors whose day is over are forgotten', () => {
  const fake = clock();
  const quota = createQuota({ perMinute: 5, perDay: 5 }, fake.now);
  quota.consume('a');
  quota.consume('b');
  assert.equal(quota.size(), 2);
  fake.advance(86_400_000);
  quota.consume('c');
  assert.equal(quota.size(), 1);
});

test('limits from the environment fall back on invalid values', () => {
  assert.equal(quotaLimit('12', 5), 12);
  assert.equal(quotaLimit(undefined, 5), 5);
  assert.equal(quotaLimit('0', 5), 5);
  assert.equal(quotaLimit('-3', 5), 5);
  assert.equal(quotaLimit('2.5', 5), 5);
  assert.equal(quotaLimit('abc', 5), 5);
});

test('the client address comes from the trusted header only when configured', () => {
  const headers = { 'x-forwarded-for': '1.1.1.1, 10.0.0.2' };
  assert.equal(clientAddress(headers, '172.18.0.1', undefined), '172.18.0.1');
  assert.equal(clientAddress(headers, '172.18.0.1', 'X-Forwarded-For'), '10.0.0.2');
  assert.equal(clientAddress({}, '172.18.0.1', 'x-forwarded-for'), '172.18.0.1');
  assert.equal(clientAddress({}, undefined, ''), 'unknown');
});

test('the visitor key is a SHA-256 hash, never the address', () => {
  const key = visitorKey('203.0.113.7');
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.notEqual(key, visitorKey('203.0.113.8'));
});

/* The quota as enforced by /api/generate, with OpenAI stubbed out. */

function fakeExchange(address) {
  const req = {
    method: 'POST',
    headers: { host: 'localhost:3000' },
    socket: { remoteAddress: address },
    body: { messages: [] },
  };
  const res = {
    statusCode: 200,
    headers: {},
    body: undefined,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  return { req, res };
}

test('/api/generate answers 429 with Retry-After once the quota is spent, before calling OpenAI', async () => {
  const { default: handler } = loadTsModule(path.join(ROOT, 'src', 'pages', 'api', 'generate.tsx'));

  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response(null, { status: 500 });
  };
  try {
    for (let i = 0; i < 2; i += 1) {
      const { req, res } = fakeExchange('198.51.100.4');
      await handler(req, res);
      assert.equal(res.statusCode, 502, 'the stubbed OpenAI failure is reported');
    }
    assert.equal(calls.length, 2);

    const { req, res } = fakeExchange('198.51.100.4');
    await handler(req, res);
    assert.equal(res.statusCode, 429);
    assert.equal(res.body.error, 'quota');
    assert.ok(Number(res.headers['retry-after']) > 0);
    assert.equal(res.body.retryAfter, Number(res.headers['retry-after']));
    assert.equal(calls.length, 2, 'a refused question never reaches OpenAI');

    const other = fakeExchange('198.51.100.5');
    await handler(other.req, other.res);
    assert.equal(other.res.statusCode, 502, 'another visitor keeps its own quota');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('/api/generate answers 404 while the chat switch is off, before any quota or OpenAI call', async () => {
  const { default: handler } = loadTsModule(path.join(ROOT, 'src', 'pages', 'api', 'generate.tsx'));
  const { settingsStore } = loadTsModule(path.join(ROOT, 'src', 'server', 'settings.ts'));
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response(null, { status: 500 });
  };
  settingsStore().update({ chat: { enabled: false } });
  try {
    const { req, res } = fakeExchange('198.51.100.40');
    await handler(req, res);
    assert.equal(res.statusCode, 404);
    assert.deepEqual(calls, []);
  } finally {
    settingsStore().reset();
    globalThis.fetch = realFetch;
  }
});

test('/api/generate follows the quota changed at runtime', async () => {
  const { default: handler } = loadTsModule(path.join(ROOT, 'src', 'pages', 'api', 'generate.tsx'));
  const { settingsStore } = loadTsModule(path.join(ROOT, 'src', 'server', 'settings.ts'));
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, { status: 500 });
  settingsStore().update({ chat: { quota: { perMinute: 1 } } });
  try {
    const first = fakeExchange('198.51.100.41');
    await handler(first.req, first.res);
    assert.equal(first.res.statusCode, 502);
    const second = fakeExchange('198.51.100.41');
    await handler(second.req, second.res);
    assert.equal(second.res.statusCode, 429);
  } finally {
    settingsStore().reset();
    globalThis.fetch = realFetch;
  }
});

test('the number of tracked clients is capped, the oldest dropped first', () => {
  const quota = createQuota({ perMinute: 1, perDay: 10 }, () => 0, 3);
  for (const client of ['a', 'b', 'c', 'd']) assert.equal(quota.consume(client).allowed, true);
  assert.equal(quota.size(), 3);
  assert.equal(quota.consume('a').allowed, true, 'a was dropped, so it starts a new window');
  assert.equal(quota.consume('d').allowed, false, 'recent clients keep their counters');
  assert.ok(MAX_TRACKED_CLIENTS >= 10_000);
});
