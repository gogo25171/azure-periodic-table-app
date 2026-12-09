/* tests/helpers.test.mjs
 *
 * Small helpers that the larger suites only reach indirectly: the Terraform
 * registry read, the build-time feature flags (MCP, Umami), the catalog type
 * helpers and the private endpoint snapshot lookups.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

process.env.NEXT_PUBLIC_LOG_LEVEL = 'silent';

const lib = (name) => path.join(ROOT, 'src', 'lib', name);

/** Loads a module afresh with some environment variables set, then restores them. */
function loadWithEnv(file, env) {
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  try {
    return loadTsModule(file, { fresh: true });
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

/** Replaces fetch while `run` executes and returns the URLs it was called with. */
async function withFetch(impl, run) {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    return impl(url, init);
  };
  try {
    await run();
  } finally {
    globalThis.fetch = realFetch;
  }
  return calls;
}

// --- Terraform registry -----------------------------------------------------

const { fetchLatestProviderRelease } = loadTsModule(lib('terraform-registry.ts'));

test('the registry release is read from the provider endpoint', async () => {
  let release;
  const calls = await withFetch(
    () => Response.json({ version: '4.20.0', published_at: '2026-12-01T10:00:00Z' }),
    async () => {
      release = await fetchLatestProviderRelease('hashicorp/azurerm');
    }
  );
  assert.deepEqual(calls, ['https://registry.terraform.io/v1/providers/hashicorp/azurerm']);
  assert.deepEqual(release, { version: '4.20.0', publishedAt: '2026-12-01T10:00:00Z' });
});

test('a registry answer without a date keeps the version', async () => {
  let release;
  await withFetch(
    () => Response.json({ version: '1.2.3' }),
    async () => {
      release = await fetchLatestProviderRelease('ovh/ovh');
    }
  );
  assert.deepEqual(release, { version: '1.2.3', publishedAt: '' });
});

test('registry errors, odd bodies and network failures resolve to undefined', async () => {
  const cases = [
    () => new Response('rate limited', { status: 429 }),
    () => Response.json({ name: 'azurerm' }),
    () => {
      throw new TypeError('fetch failed');
    },
  ];
  for (const impl of cases) {
    let release = 'unset';
    await withFetch(impl, async () => {
      release = await fetchLatestProviderRelease('hashicorp/aws');
    });
    assert.equal(release, undefined);
  }
});

// --- Build-time flags ---------------------------------------------------------

test('the MCP server is off unless NEXT_PUBLIC_ENABLE_MCP is a true value', () => {
  // The build-time flag is now the fallback of the MCP_ENABLED runtime setting.
  const { settingsDefaults } = loadTsModule(path.join(ROOT, 'src', 'server', 'settings.ts'));
  const enabled = (value) => settingsDefaults({ NEXT_PUBLIC_ENABLE_MCP: value }).mcp.enabled;
  assert.equal(enabled(''), false);
  assert.equal(enabled('maybe'), false);
  assert.equal(enabled('true'), true);
  assert.equal(enabled(' ON '), true);
});

test('Umami needs both its script URL and its website id', () => {
  const file = lib('analytics.ts');
  const off = loadWithEnv(file, {
    NEXT_PUBLIC_UMAMI_SCRIPT_URL: 'https://stats.example/script.js',
    NEXT_PUBLIC_UMAMI_WEBSITE_ID: '',
  });
  assert.equal(off.analyticsEnabled, false);

  const on = loadWithEnv(file, {
    NEXT_PUBLIC_UMAMI_SCRIPT_URL: ' https://stats.example/script.js ',
    NEXT_PUBLIC_UMAMI_WEBSITE_ID: ' site-1 ',
  });
  assert.equal(on.analyticsEnabled, true);
  assert.deepEqual(on.umamiConfig, {
    scriptUrl: 'https://stats.example/script.js',
    websiteId: 'site-1',
  });
});

test('usage event names are unique', () => {
  const { UsageEvent } = loadTsModule(lib('analytics.ts'));
  const names = Object.values(UsageEvent);
  assert.ok(names.length > 0);
  assert.equal(new Set(names).size, names.length);
});

test('trackEvent forwards to the Umami script only when tracking is on', () => {
  const tracked = [];
  globalThis.window = { umami: { track: (name, data) => tracked.push([name, data]) } };
  try {
    const off = loadWithEnv(lib('analytics.ts'), {
      NEXT_PUBLIC_UMAMI_SCRIPT_URL: '',
      NEXT_PUBLIC_UMAMI_WEBSITE_ID: '',
    });
    off.trackEvent('ignored');
    assert.deepEqual(tracked, []);

    const on = loadWithEnv(lib('analytics.ts'), {
      NEXT_PUBLIC_UMAMI_SCRIPT_URL: 'https://stats.example/script.js',
      NEXT_PUBLIC_UMAMI_WEBSITE_ID: 'site-1',
    });
    on.trackEvent(on.UsageEvent.mcpSetupOpened, { from: 'test' });
    assert.deepEqual(tracked, [['MCP setup opened', { from: 'test' }]]);

    // The script may still be loading: no umami object, no error.
    delete globalThis.window.umami;
    on.trackEvent('still loading');
  } finally {
    delete globalThis.window;
  }
});

// --- Catalog type helpers -------------------------------------------------------

const { armType, terraformResourceType } = loadTsModule(lib('catalog.ts'));

test('armType joins the Azure namespace and entity, empty elsewhere', () => {
  assert.equal(
    armType({ resource: 'Microsoft.Storage', entity: 'storageAccounts' }),
    'Microsoft.Storage/storageAccounts'
  );
  assert.equal(armType({ resource: '', entity: '' }), '');
  assert.equal(armType({}), '');
});

test('terraformResourceType reads the resource type from the registry URL', () => {
  assert.equal(
    terraformResourceType({
      terraformUrl:
        'https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/storage_account',
    }),
    'azurerm_storage_account'
  );
  assert.equal(terraformResourceType({ terraformUrl: '' }), '');
  assert.equal(terraformResourceType({ terraformUrl: 'https://example.com/not-a-registry-url' }), '');
});

// --- Private endpoint snapshot -------------------------------------------------

const { snapshotFor, fromDnsConfiguration } = loadTsModule(lib('private-endpoints.ts'));

test('snapshotFor finds an ARM type whatever its case', () => {
  const entry = snapshotFor('Microsoft.Storage/storageAccounts');
  assert.ok(entry, 'storage accounts are on the Microsoft page');
  assert.deepEqual(snapshotFor('microsoft.storage/STORAGEACCOUNTS'), entry);
  assert.equal(snapshotFor('Microsoft.Example/widgets'), undefined);
});

test('fromDnsConfiguration keeps only the clouds with group IDs', () => {
  assert.deepEqual(
    fromDnsConfiguration({
      commercial: {
        subresourceNames: ['vault'],
        privateDnsZoneNames: ['privatelink.vaultcore.azure.net'],
      },
      government: { subresourceNames: [], privateDnsZoneNames: ['ignored'] },
    }),
    {
      commercial: [
        { groups: ['vault'], zones: ['privatelink.vaultcore.azure.net'], forwarders: [] },
      ],
    }
  );
  assert.deepEqual(fromDnsConfiguration(undefined), {});
});
