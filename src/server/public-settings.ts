/* src/server/public-settings.ts */

import type { PublicSettings } from '@/lib/public-settings';
import { getSettings, type Settings } from './settings';
import { usageTrackingActive } from './usage';

/**
 * The chat can answer: today an OpenAI key. EXTENSION POINT: the AI providers
 * workstream replaces this test with "the key of `getSettings().chat.provider`
 * is set" (see src/server/settings.ts).
 */
export function chatConfigured(): boolean {
  return Boolean(process.env.OPENAI_API_KEY);
}

/** What the browser may know about the switches: no limit, no token name. */
export function publicSettings(settings: Settings = getSettings()): PublicSettings {
  return {
    mcp: { enabled: settings.mcp.enabled, access: settings.mcp.access },
    api: { enabled: settings.api.enabled, access: settings.api.access },
    chat: { enabled: settings.chat.enabled && chatConfigured() },
    usage: { enabled: usageTrackingActive() },
  };
}
