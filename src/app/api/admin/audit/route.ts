import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { siteConfig } from '@/config';
import { buildAdminReport } from '@/lib/admin-sync';
import { logger } from '@/lib/logger';
import { authorizeAdmin } from '@/server/admin-auth';
import { readSyncFile } from '@/lib/provider-sync-files';
import { githubRepository, scheduledTaskReports } from '@/lib/scheduled-tasks';
import { fetchLatestProviderRelease } from '@/lib/terraform-registry';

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

  // GITHUB_REPOSITORY (owner/repo) overrides the repository of the GitHub link.
  const repository = process.env.GITHUB_REPOSITORY || githubRepository(siteConfig.github);
  const token = process.env.GITHUB_TOKEN || undefined;
  const report = await buildAdminReport({
    iconExists,
    listSnippetFiles,
    readSync: (provider) => readSyncFile(provider),
    // Cached by Next for an hour (src/lib/terraform-registry.ts).
    fetchRelease: fetchLatestProviderRelease,
    schedules: () => scheduledTaskReports(repository, token),
    github: { repository, tokenConfigured: Boolean(token) },
  });
  logger.info(
    'admin',
    `Audit finished: ${report.totals.errors} error(s), ${report.totals.warnings} warning(s)`
  );
  return NextResponse.json(report);
}
