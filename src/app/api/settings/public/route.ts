/* src/app/api/settings/public/route.ts */

import { jsonResponse } from '@/server/access';
import { publicSettings } from '@/server/public-settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Runtime switches for the page: the "Connect an agent" button, the chat and
 * Umami follow them. Holds no limit, token, path or secret.
 */
export function GET() {
  return jsonResponse(publicSettings());
}
