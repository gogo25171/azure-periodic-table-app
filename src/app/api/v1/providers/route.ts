/* src/app/api/v1/providers/route.ts */

import { restHandler } from '@/server/rest-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = restHandler('listProviders');
