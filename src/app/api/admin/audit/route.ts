import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { auditProviders } from '@/lib/data-audit';
import { logger } from '@/lib/logger';
import { authorizeAdmin } from '@/server/admin-auth';

export const dynamic = 'force-dynamic';

const iconCache = new Map<string, boolean>();

/** Resolves an `icon` path from a data file against the public/ directory. */
function iconExists(_provider: string, iconPath: string): boolean {
  const cached = iconCache.get(iconPath);
  if (cached !== undefined) return cached;

  const relative = iconPath.replace(/^\/+/, '');
  const fullPath = path.join(process.cwd(), 'public', relative);
  const exists = fs.existsSync(fullPath);
  iconCache.set(iconPath, exists);
  return exists;
}

/** Lists public/<provider>/code/<language>/, read fresh on every audit. */
function listSnippetFiles(provider: string, language: string): string[] {
  const directory = path.join(process.cwd(), 'public', provider, 'code', language);
  return fs.existsSync(directory) ? fs.readdirSync(directory) : [];
}

/** Without ADMIN_PASSWORD the admin API answers as if it did not exist. */
function notFound() {
  return NextResponse.json({ error: 'not-found' }, { status: 404 });
}

/** Tells the client whether the admin interface is usable at all. */
export async function GET() {
  if (!process.env.ADMIN_PASSWORD) return notFound();
  return NextResponse.json({ configured: true });
}

/** Password, origin, JSON and rate limit checks: see src/server/admin-auth.ts. */
export async function POST(request: Request) {
  const admin = await authorizeAdmin(request, 'audit');
  if (!admin.ok) return admin.response;

  const report = auditProviders({ iconExists, listSnippetFiles });
  logger.info(
    'admin',
    `Audit finished: ${report.totals.errors} error(s), ${report.totals.warnings} warning(s)`
  );

  return NextResponse.json(report);
}
