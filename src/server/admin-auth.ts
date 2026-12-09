/* src/server/admin-auth.ts */

import { createHash, timingSafeEqual } from 'node:crypto';
import { logger } from '@/lib/logger';
import { isAllowedOrigin } from '@/lib/mcp-config';
import { errorResponse, rateLimiter, requestAddress, userAgent, type RateLimiter } from './access';
import { anonymizeAddress, callLog, type CallLog } from './call-log';

/**
 * Checks shared by the admin API routes. There is no session: every request
 * carries the password in its JSON body, so there is no cookie a page of
 * another site could ride on. On top of that, a request must be JSON (a
 * cross-site form cannot send that without a CORS preflight, which is never
 * granted), come from the site itself when it has an Origin, and stay under
 * a rate limit per address that slows down password guessing.
 */

/** Admin requests per address. */
export const ADMIN_RATE_LIMIT = { perMinute: 20, perDay: 500 };
export const MAX_ADMIN_BODY_BYTES = 16 * 1024;
/** Below this length the admin page warns that ADMIN_PASSWORD is easy to guess. */
export const MIN_ADMIN_PASSWORD_LENGTH = 12;

/**
 * Constant-time comparison: hashing gives both sides the same length, so
 * neither the length of the password nor the first differing character shows
 * in the response time.
 */
export function passwordMatches(candidate: string, expected: string): boolean {
  if (!expected) return false;
  const a = createHash('sha256').update(candidate, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(a, b);
}

export type AdminGranted = {
  ok: true;
  body: Record<string, unknown>;
  /** Anonymised address. */
  ip: string;
  client?: string;
};

export type AdminDenied = { ok: false; response: Response };

export type AdminDeps = {
  password?: string;
  limiter?: RateLimiter;
  log?: CallLog;
};

/**
 * Runs the checks in order: configured (404), origin (403), JSON (415), rate
 * limit (429), body (400/413), password (401). Refusals other than 404 are
 * written to the call log; the password never is.
 */
export async function authorizeAdmin(
  request: Request,
  action: string,
  deps: AdminDeps = {}
): Promise<AdminGranted | AdminDenied> {
  const started = Date.now();
  const expected = 'password' in deps ? deps.password : process.env.ADMIN_PASSWORD;
  const log = deps.log ?? callLog();
  const ip = anonymizeAddress(requestAddress(request));
  const client = userAgent(request);
  const deny = (status: number, code: string, message: string, headers: Record<string, string> = {}): AdminDenied => {
    if (status !== 404) {
      log.record({ surface: 'admin', name: action, client, ip, status, ok: false, durationMs: Date.now() - started });
    }
    return { ok: false, response: errorResponse(status, code, message, headers) };
  };

  // Without ADMIN_PASSWORD the admin API answers as if it did not exist.
  if (!expected) return deny(404, 'not_found', 'Not found.');
  if (!isAllowedOrigin(request)) return deny(403, 'forbidden_origin', 'Cross-site requests are refused.');
  if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    return deny(415, 'unsupported_media_type', 'Send application/json.');
  }
  const quota = (deps.limiter ?? rateLimiter()).consume('admin', `ip:${ip}`, ADMIN_RATE_LIMIT);
  if (!quota.allowed) {
    return deny(429, 'rate_limited', `Too many requests, retry in ${quota.retryAfterSeconds} s.`, {
      'retry-after': String(quota.retryAfterSeconds),
    });
  }

  const tooLarge = () => deny(413, 'payload_too_large', 'Request body too large.');
  if (Number(request.headers.get('content-length') ?? 0) > MAX_ADMIN_BODY_BYTES) return tooLarge();
  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_ADMIN_BODY_BYTES) return tooLarge();
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object');
    body = parsed as Record<string, unknown>;
  } catch {
    return deny(400, 'bad_request', 'The body must be a JSON object.');
  }

  const password = typeof body.password === 'string' ? body.password : '';
  if (!passwordMatches(password, expected)) {
    logger.warn('admin', `Rejected an admin request (${action}): wrong password`);
    return deny(401, 'unauthorized', 'Wrong password.');
  }
  delete body.password;
  return { ok: true, body, ip, client };
}
