/* src/server/access.ts */

import { isAllowedOrigin } from '@/lib/mcp-config';
import { clientAddress, createQuota, type QuotaLimits } from './chat-quota';
import { anonymizeAddress, callLog, cleanLabel, type CallLog, type Surface } from './call-log';
import { getSettings, type SurfaceSettings } from './settings';
import { processSingleton } from './singleton';
import { tokenStore } from './tokens';

/**
 * Protection shared by the MCP server and the REST API: on/off switch,
 * access mode (public or Bearer token), rate limit per token or per hashed
 * address, and the log line of every refused request.
 */

export type AccessMode = 'off' | 'public' | 'token';

/** Surfaces protected by an access mode (the chat and the admin have their own checks). */
export type ProtectedSurface = 'mcp' | 'api';

/** What checkAccess needs from the token store: the name behind a secret. */
export type TokenVerifier = { verify(candidate: string | undefined): { name: string } | undefined };

/** Value of `Authorization: Bearer <token>`, if any. */
export function bearerToken(request: Request): string | undefined {
  const header = request.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match?.[1];
}

/**
 * Trusted header holding the client address: CLIENT_IP_HEADER, or the older
 * CHAT_CLIENT_IP_HEADER of the chat quota.
 */
export function trustedIpHeader(): string | undefined {
  return process.env.CLIENT_IP_HEADER?.trim() || process.env.CHAT_CLIENT_IP_HEADER?.trim() || undefined;
}

/**
 * Address of the client of an App Router request. Route handlers get no TCP
 * peer address, so without a trusted header the `x-forwarded-for` that
 * `next start` fills in from the socket is used. A client reaching Next
 * directly can send its own `x-forwarded-for`: set CLIENT_IP_HEADER behind a
 * reverse proxy, or use the token mode, for limits that cannot be dodged.
 */
export function requestAddress(request: Request, trustedHeader: string | undefined = trustedIpHeader()): string {
  const headers: Record<string, string> = {};
  request.headers.forEach((value, key) => {
    headers[key] = value;
  });
  const forwarded = headers['x-forwarded-for']?.split(',').map((part) => part.trim()).filter(Boolean);
  return clientAddress(headers, forwarded?.pop(), trustedHeader);
}

/** User-Agent, trimmed, as the client name of the log. */
export function userAgent(request: Request): string | undefined {
  return cleanLabel(request.headers.get('user-agent'));
}

/** Effective mode of a surface: its switch, then its access setting. */
export function accessMode(settings: Pick<SurfaceSettings, 'enabled' | 'access'>): AccessMode {
  return settings.enabled ? settings.access : 'off';
}

/**
 * One fixed-window limiter per surface, recreated when its limits change
 * (which resets the counters of that surface).
 */
export function createRateLimiter(now: () => number = Date.now) {
  const limiters = new Map<string, { signature: string; quota: ReturnType<typeof createQuota> }>();
  return {
    consume(surface: string, client: string, limits: QuotaLimits) {
      const signature = `${limits.perMinute}/${limits.perDay}`;
      let limiter = limiters.get(surface);
      if (!limiter || limiter.signature !== signature) {
        limiter = { signature, quota: createQuota(limits, now) };
        limiters.set(surface, limiter);
      }
      return limiter.quota.consume(client);
    },
  };
}

export type RateLimiter = ReturnType<typeof createRateLimiter>;

export function rateLimiter(): RateLimiter {
  return processSingleton('rate-limiter', () => createRateLimiter());
}

export type AccessGranted = {
  allowed: true;
  mode: AccessMode;
  /** Name of the token presented, if it is a known one. */
  token?: string;
  /** Anonymised address. */
  ip: string;
  client?: string;
};

export type AccessDenied = {
  allowed: false;
  status: 401 | 403 | 404 | 429;
  error: 'not_found' | 'forbidden_origin' | 'unauthorized' | 'rate_limited';
  message: string;
  retryAfterSeconds?: number;
  token?: string;
  ip: string;
  client?: string;
};

export type AccessResult = AccessGranted | AccessDenied;

export type AccessOptions = {
  settings: SurfaceSettings;
  tokens: TokenVerifier;
  limiter: RateLimiter;
  surface: string;
  /** Refuse browser requests from other sites (the MCP route). */
  checkOrigin?: boolean;
  /** False for documents anyone may read even in token mode (the OpenAPI file). */
  requireToken?: boolean;
};

/**
 * Decides whether a request may go through, in this order: switch (404),
 * origin (403), token (401), rate limit (429). In public mode a valid token
 * still names the caller and gets its own rate limit; an unknown one is
 * ignored.
 */
export function checkAccess(request: Request, options: AccessOptions): AccessResult {
  const ip = anonymizeAddress(requestAddress(request));
  const client = userAgent(request);
  const mode = accessMode(options.settings);
  if (mode === 'off') {
    return { allowed: false, status: 404, error: 'not_found', message: 'Not found.', ip, client };
  }
  if (options.checkOrigin && !isAllowedOrigin(request)) {
    return {
      allowed: false,
      status: 403,
      error: 'forbidden_origin',
      message: 'Requests from pages of other sites are refused.',
      ip,
      client,
    };
  }
  const token = options.tokens.verify(bearerToken(request))?.name;
  if (mode === 'token' && options.requireToken !== false && !token) {
    return {
      allowed: false,
      status: 401,
      error: 'unauthorized',
      message: 'A valid token is required: send "Authorization: Bearer <token>".',
      ip,
      client,
    };
  }
  const quota = options.limiter.consume(options.surface, token ? `token:${token}` : `ip:${ip}`, options.settings.rateLimit);
  if (!quota.allowed) {
    return {
      allowed: false,
      status: 429,
      error: 'rate_limited',
      message: `Too many requests, retry in ${quota.retryAfterSeconds} s.`,
      retryAfterSeconds: quota.retryAfterSeconds,
      token,
      ip,
      client,
    };
  }
  return { allowed: true, mode, token, ip, client };
}

/** JSON answer that is never cached (admin and API answers depend on the caller). */
export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

/** JSON error body shared by every protected route: `{ error: { code, message } }`. */
export function errorResponse(
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {}
): Response {
  return jsonResponse({ error: { code, message } }, status, headers);
}

/** Response for a refused request, with Retry-After or WWW-Authenticate when relevant. */
export function deniedResponse(denied: AccessDenied): Response {
  const headers: Record<string, string> = {};
  if (denied.retryAfterSeconds !== undefined) headers['retry-after'] = String(denied.retryAfterSeconds);
  if (denied.status === 401) headers['www-authenticate'] = 'Bearer realm="cloud-periodic-table"';
  return errorResponse(denied.status, denied.error, denied.message, headers);
}

export type ProtectOptions = {
  /** Name written in the log for a refused request. */
  name: string;
  checkOrigin?: boolean;
  requireToken?: boolean;
  log?: CallLog;
};

/**
 * `checkAccess` with the settings, tokens and limiter of this server. A
 * refused request is logged here and answered with `response`.
 */
export function protect(
  request: Request,
  surface: ProtectedSurface,
  options: ProtectOptions
): AccessGranted | (AccessDenied & { response: Response }) {
  const started = Date.now();
  const result = checkAccess(request, {
    settings: getSettings()[surface],
    tokens: tokenStore(),
    limiter: rateLimiter(),
    surface,
    checkOrigin: options.checkOrigin,
    requireToken: options.requireToken,
  });
  if (result.allowed) return result;
  // A disabled surface is not logged: it does not exist.
  if (result.status !== 404) {
    (options.log ?? callLog()).record({
      surface: surface as Surface,
      name: options.name,
      client: result.client,
      token: result.token,
      ip: result.ip,
      status: result.status,
      ok: false,
      durationMs: Date.now() - started,
    });
  }
  return { ...result, response: deniedResponse(result) };
}
