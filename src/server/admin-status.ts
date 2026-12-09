/* src/server/admin-status.ts */

import { analyticsEnabled } from '@/lib/analytics';
import { accessMode, trustedIpHeader } from './access';
import { MIN_ADMIN_PASSWORD_LENGTH } from './admin-auth';
import { callLog, type CallLog } from './call-log';
import { ensureWritable, resolveDataDir } from './data-dir';
import { chatConfigured } from './public-settings';
import { settingsStore, type Settings, type SettingsStore } from './settings';
import { tokenStore, type TokenStore } from './tokens';
import { usageTrackingActive } from './usage';

/** Latest calls returned to the admin page. */
export const RECENT_CALLS = 100;

/** Codes of the configuration warnings shown at the top of the admin section. */
export type AdminWarning =
  | 'no-data-dir'
  | 'data-dir-error'
  | 'settings-file-error'
  | 'tokens-file-error'
  | 'ignored-env-tokens'
  | 'mcp-token-mode-without-token'
  | 'api-token-mode-without-token'
  | 'no-client-ip-header'
  | 'weak-admin-password';

export type WarningInput = {
  settings: Settings;
  tokenCount: number;
  dataDir: { path?: string; error?: string; writable: boolean };
  settingsError?: string;
  tokensError?: string;
  ignoredEnvTokens: number;
  clientIpHeader?: string;
  adminPasswordLength: number;
};

/** What the admin should fix or know, from the most to the least serious. */
export function configurationWarnings(input: WarningInput): AdminWarning[] {
  const warnings: AdminWarning[] = [];
  if (input.dataDir.error || (input.dataDir.path && !input.dataDir.writable)) warnings.push('data-dir-error');
  else if (!input.dataDir.path) warnings.push('no-data-dir');
  if (input.settingsError?.startsWith('settings.json')) warnings.push('settings-file-error');
  if (input.tokensError?.startsWith('tokens.json')) warnings.push('tokens-file-error');
  if (input.ignoredEnvTokens > 0) warnings.push('ignored-env-tokens');
  for (const surface of ['mcp', 'api'] as const) {
    if (accessMode(input.settings[surface]) === 'token' && input.tokenCount === 0) {
      warnings.push(`${surface}-token-mode-without-token`);
    }
  }
  const limited = (['mcp', 'api'] as const).some((surface) => input.settings[surface].enabled) || input.settings.chat.enabled;
  if (limited && !input.clientIpHeader) warnings.push('no-client-ip-header');
  if (input.adminPasswordLength > 0 && input.adminPasswordLength < MIN_ADMIN_PASSWORD_LENGTH) {
    warnings.push('weak-admin-password');
  }
  return warnings;
}

export type AdminStatusDeps = {
  store?: SettingsStore;
  tokens?: TokenStore;
  log?: CallLog;
};

/**
 * Everything the "API & MCP" section of /admin shows: effective settings,
 * where they come from, the tokens (names and metadata, never a secret or a
 * hash), the data directory, warnings, the counters and the latest calls.
 */
export function adminStatus(deps: AdminStatusDeps = {}) {
  const store = deps.store ?? settingsStore();
  const tokens = deps.tokens ?? tokenStore();
  const log = deps.log ?? callLog();
  const settings = store.get();
  const dataDir = resolveDataDir();
  const writable = ensureWritable(dataDir.path);
  const storeStatus = store.status();
  const tokenStatus = tokens.status();
  const clientIpHeader = trustedIpHeader();
  return {
    settings,
    defaults: store.defaults(),
    overrides: store.overrides(),
    store: storeStatus,
    effective: {
      mcp: { mode: accessMode(settings.mcp) },
      api: { mode: accessMode(settings.api) },
      chat: { configured: chatConfigured(), active: settings.chat.enabled && chatConfigured() },
      usage: { umamiConfigured: analyticsEnabled, active: usageTrackingActive() },
    },
    tokens: { list: tokens.list(), ...tokenStatus },
    warnings: configurationWarnings({
      settings,
      tokenCount: tokens.count(),
      dataDir: { path: dataDir.path, error: dataDir.error, writable },
      settingsError: storeStatus.error,
      tokensError: tokenStatus.error,
      ignoredEnvTokens: tokenStatus.ignored.length,
      clientIpHeader,
      adminPasswordLength: (process.env.ADMIN_PASSWORD ?? '').length,
    }),
    siteUrl: process.env.NEXT_PUBLIC_SITE_URL?.trim() || null,
    clientIpHeader: clientIpHeader ?? null,
    dataDir: {
      path: dataDir.path ?? null,
      error: dataDir.error ?? null,
      writable,
    },
    log: {
      startedAt: log.startedAt(),
      capacity: log.capacity(),
      file: log.file() ?? null,
      counters: log.counters(),
      recent: log.recent(RECENT_CALLS),
    },
  };
}

export type AdminStatus = ReturnType<typeof adminStatus>;
