/* src/app/api/admin/tokens/route.ts */

import { authorizeAdmin } from '@/server/admin-auth';
import { errorResponse, jsonResponse } from '@/server/access';
import { callLog } from '@/server/call-log';
import { tokenStore } from '@/server/tokens';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TOKEN_ACTIONS = ['list', 'create', 'revoke'] as const;
type Action = (typeof TOKEN_ACTIONS)[number];

function isAction(value: unknown): value is Action {
  return typeof value === 'string' && (TOKEN_ACTIONS as readonly string[]).includes(value);
}

const ERRORS: Record<string, [number, string]> = {
  'invalid-name': [400, 'Use 1 to 40 letters, digits, dots, dashes or underscores.'],
  duplicate: [409, 'A token with this name already exists.'],
  limit: [409, 'Too many tokens: revoke unused ones first.'],
  'not-found': [404, 'No token with this name.'],
  'env-token': [409, 'This token comes from API_TOKENS: remove it there and restart the server.'],
  'write-failed': [500, 'The tokens could not be written to DATA_DIR.'],
};

/**
 * API tokens of /admin. POST `{ password, action, name }`:
 * - `list`: names and metadata (never a secret or a hash);
 * - `create` with `name`: answers the secret, the only time it is shown;
 * - `revoke` with `name`: the token stops working at once.
 * Creations and revocations go to the audit log, with the name only.
 */
export async function POST(request: Request) {
  const started = Date.now();
  const admin = await authorizeAdmin(request, 'tokens');
  if (!admin.ok) return admin.response;

  const { action, name } = admin.body;
  const store = tokenStore();
  const log = callLog();
  let response: Response;
  if (!isAction(action)) {
    response = errorResponse(400, 'bad_request', `action must be one of ${TOKEN_ACTIONS.join(', ')}.`);
  } else if (action === 'list') {
    response = jsonResponse({ tokens: store.list(), status: store.status() });
  } else {
    const result = action === 'create' ? store.create(name) : store.revoke(name);
    if (result.ok) {
      log.audit(
        `token-${action}`,
        [{ key: `tokens.${result.token.name}`, from: action === 'create' ? null : 'active', to: action === 'create' ? 'active' : null }],
        admin.ip
      );
      response = jsonResponse({
        token: result.token,
        ...('secret' in result && { secret: result.secret }),
        tokens: store.list(),
      });
    } else {
      const [status, message] = ERRORS[result.error] ?? [500, 'Error.'];
      response = errorResponse(status, result.error.replace(/-/g, '_'), message);
    }
  }
  log.record({
    surface: 'admin',
    name: `tokens.${isAction(action) ? action : 'invalid'}`,
    client: admin.client,
    ip: admin.ip,
    status: response.status,
    ok: response.ok,
    durationMs: Date.now() - started,
  });
  return response;
}
