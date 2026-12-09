/* tests/usage.test.mjs
 *
 * Server-side usage events (src/server/usage.ts): the Umami payload, and the
 * events the MCP and chat routes record. Umami is switched on by setting its
 * variables before the modules load; `fetch` is stubbed to capture the posts.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

process.env.NEXT_PUBLIC_UMAMI_SCRIPT_URL = 'https://stats.example/script.js';
process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID = 'site-123';
process.env.NEXT_PUBLIC_ENABLE_MCP = 'true';
process.env.NEXT_PUBLIC_SITE_URL = 'https://tables.example/';
process.env.NEXT_PUBLIC_LOG_LEVEL = 'silent';
process.env.OPENAI_API_KEY = 'sk-test';
process.env.CHAT_ENABLED = 'true';
process.env.CHAT_QUOTA_PER_MINUTE = '1';

const usage = loadTsModule(path.join(ROOT, 'src', 'server', 'usage.ts'));
const { POST } = loadTsModule(path.join(ROOT, 'src', 'app', 'api', 'mcp', 'route.ts'));
const { default: generate } = loadTsModule(path.join(ROOT, 'src', 'pages', 'api', 'generate.tsx'));

const UMAMI = 'https://stats.example/api/send';

/** Replaces fetch for the duration of `run` and returns the Umami events posted. */
async function captureEvents(run) {
  const events = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url) === UMAMI) {
      events.push({ headers: init.headers, body: JSON.parse(init.body) });
      return new Response('{}', { status: 200 });
    }
    return new Response(null, { status: 500 }); // OpenAI
  };
  try {
    await run();
    // Events are sent in the background once the handler has answered.
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    globalThis.fetch = realFetch;
  }
  return events;
}

function mcp(method, params) {
  return POST(
    new Request('http://localhost:3000/api/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
  );
}

test('the Umami endpoint sits next to the tracking script', () => {
  assert.equal(usage.umamiEndpoint('https://stats.example/script.js'), UMAMI);
  assert.equal(usage.umamiEndpoint('https://example.com/umami/script.js'), 'https://example.com/umami/api/send');
  assert.equal(usage.umamiEndpoint('not a url'), undefined);
});

test('the event body follows the Umami /api/send format', () => {
  const body = usage.umamiEvent('site-123', { name: 'MCP lookup', data: { tool: 'get_resource' } }, {
    hostname: 'tables.example',
    url: '/api/mcp',
  });
  assert.deepEqual(body, {
    type: 'event',
    payload: {
      website: 'site-123',
      hostname: 'tables.example',
      url: '/api/mcp',
      name: 'MCP lookup',
      data: { tool: 'get_resource' },
    },
  });
  assert.equal('data' in usage.umamiEvent('s', { name: 'x' }, { hostname: 'h', url: '/' }).payload, false);
});

test('the event host name prefers NEXT_PUBLIC_SITE_URL over the Host header', () => {
  assert.equal(usage.eventHostname('https://tables.example/', 'localhost:3000'), 'tables.example');
  assert.equal(usage.eventHostname('', 'localhost:3000'), 'localhost');
  assert.equal(usage.eventHostname('not a url', undefined), 'localhost');
});

test('initialize records "MCP connected" with the client name', async () => {
  const events = await captureEvents(async () => {
    const response = await mcp('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'claude-code', version: '2.0.0' },
    });
    assert.equal(response.status, 200);
  });
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].body.payload, {
    website: 'site-123',
    hostname: 'tables.example',
    url: '/api/mcp',
    name: 'MCP connected',
    data: { client: 'claude-code' },
  });
  assert.equal(events[0].headers['user-agent'], usage.SERVER_USER_AGENT);
});

test('a successful tool call records "MCP lookup" with the tool name', async () => {
  const events = await captureEvents(async () => {
    const response = await mcp('tools/call', { name: 'search_resources', arguments: { query: 'storage' } });
    assert.equal(response.status, 200);
  });
  assert.deepEqual(
    events.map((event) => [event.body.payload.name, event.body.payload.data]),
    [['MCP lookup', { tool: 'search_resources' }]]
  );
});

test('listing tools or a failed call records nothing', async () => {
  const events = await captureEvents(async () => {
    await mcp('tools/list', {});
    await mcp('tools/call', { name: 'get_resource', arguments: { id: 'does-not-exist' } });
  });
  assert.deepEqual(events, []);
});

test('the chat records each question and each refusal', async () => {
  const exchange = () => {
    const res = {
      statusCode: 200,
      setHeader() {},
      status(code) {
        this.statusCode = code;
        return this;
      },
      json() {
        return this;
      },
    };
    const req = { method: 'POST', headers: { host: 'localhost:3000' }, socket: { remoteAddress: '192.0.2.1' }, body: {} };
    return generate(req, res).then(() => res.statusCode);
  };
  const statuses = [];
  const events = await captureEvents(async () => {
    statuses.push(await exchange(), await exchange());
  });
  assert.deepEqual(statuses, [502, 429]);
  assert.deepEqual(
    events.map((event) => [event.body.payload.name, event.body.payload.url]),
    [
      ['Chat question', '/api/generate'],
      ['Chat quota reached', '/api/generate'],
    ]
  );
});

test('a failing Umami never breaks the request', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error('Umami is down');
  };
  try {
    const response = await mcp('tools/call', { name: 'search_resources', arguments: { query: 'dns' } });
    assert.equal(response.status, 200);
    await usage.recordUsage([{ name: 'x' }], { hostname: 'h', url: '/' });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('the usage switch of the runtime settings stops every server event', async () => {
  const { settingsStore } = loadTsModule(path.join(ROOT, 'src', 'server', 'settings.ts'));
  settingsStore().update({ usage: { enabled: false } });
  try {
    assert.equal(usage.usageTrackingActive(), false);
    const events = await captureEvents(async () => {
      await mcp('tools/call', { name: 'search_resources', arguments: { query: 'dns' } });
      await usage.recordUsage([{ name: 'x' }], { hostname: 'h', url: '/' });
    });
    assert.deepEqual(events, []);
  } finally {
    settingsStore().reset();
  }
  assert.equal(usage.usageTrackingActive(), true);
});
