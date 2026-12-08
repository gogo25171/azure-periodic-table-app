/* tests/chat-quota.test.mjs
 *
 * The per-visitor quota of the AI chat (src/server/chat-quota.ts), driven by a
 * fake clock.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const { clientAddress, createQuota, quotaLimit, visitorKey } = loadTsModule(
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
