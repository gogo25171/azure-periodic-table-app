#!/usr/bin/env node
/* scripts/run-tests.mjs
 *
 * Runs the test suite with the built-in Node.js runner.
 *
 * The obvious invocations are not portable: `node --test "tests/**\/*.test.mjs"`
 * needs the glob support of Node 22 (older local installs lack it), and `node --test tests`
 * fails on Windows, where the directory is resolved as a module. Listing the
 * files here works everywhere.
 *
 *   node scripts/run-tests.mjs              # every test
 *   node scripts/run-tests.mjs i18n         # only the files matching "i18n"
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from './lib/paths.mjs';

const filters = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
const nodeOptions = process.argv.slice(2).filter((arg) => arg.startsWith('-'));

const testsDir = path.join(ROOT, 'tests');

if (!fs.existsSync(testsDir)) {
  console.error('No tests/ directory found.');
  process.exit(1);
}

const files = fs
  .readdirSync(testsDir)
  .filter((file) => file.endsWith('.test.mjs'))
  .filter((file) => filters.length === 0 || filters.some((f) => file.includes(f)))
  .map((file) => path.join('tests', file))
  .sort();

if (files.length === 0) {
  console.error(
    filters.length > 0
      ? `No test file matches ${filters.join(', ')}.`
      : 'No test file found in tests/.'
  );
  process.exit(1);
}

// The runtime settings of the server (src/server/settings.ts) read these at
// start-up. A developer's .env (loaded by Docker Compose) must neither change
// what the tests expect nor let them write into the real DATA_DIR.
const RUNTIME_VARIABLES = /^(DATA_DIR|API_TOKENS|ADMIN_PASSWORD|(MCP|API)_(ENABLED|ACCESS|RATE_LIMIT_PER_MINUTE|RATE_LIMIT_PER_DAY)|CHAT_ENABLED|USAGE_TRACKING_ENABLED|CLIENT_IP_HEADER|CHAT_CLIENT_IP_HEADER|CALL_LOG_SIZE|CALL_LOG_MAX_BYTES)$/;
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !RUNTIME_VARIABLES.test(name)));

const result = spawnSync(process.execPath, ['--test', ...nodeOptions, ...files], {
  cwd: ROOT,
  stdio: 'inherit',
  env,
});

process.exit(result.status ?? 1);
