/* src/lib/public-settings.ts */

/**
 * Runtime state of the switches that the browser needs, served by
 * `GET /api/settings/public`. `NEXT_PUBLIC_*` variables are frozen at build
 * time, so the page asks the server instead of reading them.
 */
export type PublicSettings = {
  mcp: { enabled: boolean; access: 'public' | 'token' };
  api: { enabled: boolean; access: 'public' | 'token' };
  /** The chat switch is on and the server has what the chat needs. */
  chat: { enabled: boolean };
  /** Umami is configured and the usage tracking switch is on. */
  usage: { enabled: boolean };
};

export const PUBLIC_SETTINGS_PATH = '/api/settings/public';

/** Everything off: what the page assumes until the server answers, or when it cannot (static hosting). */
export const PUBLIC_SETTINGS_OFF: PublicSettings = {
  mcp: { enabled: false, access: 'public' },
  api: { enabled: false, access: 'public' },
  chat: { enabled: false },
  usage: { enabled: false },
};

/** Validates the answer of the route; anything unexpected means "everything off". */
export function parsePublicSettings(value: unknown): PublicSettings {
  const data = value as Partial<Record<keyof PublicSettings, Record<string, unknown>>> | null;
  if (!data || typeof data !== 'object') return PUBLIC_SETTINGS_OFF;
  const flag = (section: keyof PublicSettings) => data[section]?.enabled === true;
  const access = (section: 'mcp' | 'api') => (data[section]?.access === 'token' ? 'token' : 'public');
  return {
    mcp: { enabled: flag('mcp'), access: access('mcp') },
    api: { enabled: flag('api'), access: access('api') },
    chat: { enabled: flag('chat') },
    usage: { enabled: flag('usage') },
  };
}
