/* src/app/api/admin/settings/route.ts */

import { authorizeAdmin } from '@/server/admin-auth';
import { errorResponse, jsonResponse } from '@/server/access';
import { adminStatus } from '@/server/admin-status';
import { callLog } from '@/server/call-log';
import { settingsStore } from '@/server/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SETTINGS_ACTIONS = ['status', 'update', 'reset'] as const;
type Action = (typeof SETTINGS_ACTIONS)[number];

function isAction(value: unknown): value is Action {
  return typeof value === 'string' && (SETTINGS_ACTIONS as readonly string[]).includes(value);
}

/**
 * "API & MCP" section of /admin. POST `{ password, action }`:
 * - `status`: effective configuration, tokens, warnings, counters and latest calls;
 * - `update` with `patch` (a partial settings object): validates and stores it;
 * - `reset`: drops every override, back to the environment defaults.
 * Every change is written to the audit log by the settings store.
 */
export async function POST(request: Request) {
  const started = Date.now();
  const admin = await authorizeAdmin(request, 'settings');
  if (!admin.ok) return admin.response;

  const action = admin.body.action;
  const store = settingsStore();
  let response: Response;
  if (!isAction(action)) {
    response = errorResponse(400, 'bad_request', `action must be one of ${SETTINGS_ACTIONS.join(', ')}.`);
  } else if (action === 'status') {
    response = jsonResponse(adminStatus());
  } else {
    const result = action === 'reset' ? store.reset(admin.ip) : store.update(admin.body.patch, admin.ip);
    if (result.ok) {
      response = jsonResponse({ ...adminStatus(), changes: result.changes });
    } else if (result.error === 'invalid') {
      response = jsonResponse(
        { error: { code: 'invalid_settings', message: 'Invalid settings.', issues: result.issues ?? [] } },
        400
      );
    } else {
      response = errorResponse(500, 'write_failed', 'The settings could not be written to DATA_DIR.');
    }
  }
  callLog().record({
    surface: 'admin',
    name: `settings.${isAction(action) ? action : 'invalid'}`,
    client: admin.client,
    ip: admin.ip,
    status: response.status,
    ok: response.ok,
    durationMs: Date.now() - started,
  });
  return response;
}
