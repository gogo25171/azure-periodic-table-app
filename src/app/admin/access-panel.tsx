'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { CopyBox } from '@/components/ui/copy-box';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslation } from '@/i18n/LanguageContext';
import type { TranslationKey } from '@/i18n/dictionaries';
import { logger } from '@/lib/logger';
import type { AdminStatus, AdminWarning } from '@/server/admin-status';
import type { LogEntry } from '@/server/call-log';
import type { Settings } from '@/server/settings';

type Surface = 'mcp' | 'api';
type Limits = { perMinute: number; perDay: number };

const SURFACES: Surface[] = ['mcp', 'api'];

const WARNING_KEYS: Record<AdminWarning, TranslationKey> = {
  'no-data-dir': 'access.warning.noDataDir',
  'data-dir-error': 'access.warning.dataDirError',
  'settings-file-error': 'access.warning.settingsFile',
  'tokens-file-error': 'access.warning.tokensFile',
  'ignored-env-tokens': 'access.warning.ignoredTokens',
  'mcp-token-mode-without-token': 'access.warning.mcpNoToken',
  'api-token-mode-without-token': 'access.warning.apiNoToken',
  'no-client-ip-header': 'access.warning.noIpHeader',
  'weak-admin-password': 'access.warning.weakPassword',
};

/** POSTs to an admin route with the password; the answer is JSON either way. */
async function adminPost(route: string, password: string, body: Record<string, unknown>) {
  const response = await fetch(route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password, ...body }),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: response.ok, status: response.status, data };
}

function errorText(data: Record<string, unknown>): string {
  const error = data.error as { message?: string; issues?: string[] } | undefined;
  return [error?.message, ...(error?.issues ?? [])].filter(Boolean).join(' ');
}

function LimitInputs({
  id,
  value,
  onChange,
}: {
  id: string;
  value: Limits;
  onChange: (value: Limits) => void;
}) {
  const t = useTranslation();
  const field = (key: keyof Limits, label: string) => (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`${id}-${key}`}>{label}</Label>
      <Input
        id={`${id}-${key}`}
        type="number"
        min={1}
        className="w-32"
        value={value[key]}
        onChange={(event) => onChange({ ...value, [key]: Number(event.target.value) })}
      />
    </div>
  );
  return (
    <div className="flex flex-wrap gap-4">
      {field('perMinute', t('access.perMinute'))}
      {field('perDay', t('access.perDay'))}
    </div>
  );
}

function Toggle({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label htmlFor={id} className="flex items-center gap-2 text-sm font-medium">
      <input id={id} type="checkbox" className="h-4 w-4" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );
}

function entryLabel(entry: LogEntry): string {
  if (entry.kind === 'settings') {
    return entry.changes.map((change) => `${change.key}: ${JSON.stringify(change.from)} → ${JSON.stringify(change.to)}`).join(', ');
  }
  return [entry.client, entry.token && `token ${entry.token}`].filter(Boolean).join(' · ');
}

/**
 * "API & MCP" section of /admin: switches, access modes, rate limits, API
 * tokens and the call log. Every request carries the password typed in the
 * dashboard; nothing is kept in the browser beyond this page.
 */
export default function AccessPanel({ password }: { password: string }) {
  const t = useTranslation();
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [tokenName, setTokenName] = useState('');
  const [secret, setSecret] = useState<{ name: string; value: string } | null>(null);

  const apply = useCallback((data: Record<string, unknown>) => {
    const next = data as unknown as AdminStatus;
    setStatus(next);
    setDraft(structuredClone(next.settings));
  }, []);

  const run = useCallback(
    async (route: string, body: Record<string, unknown>, success?: string) => {
      setBusy(true);
      setMessage(null);
      try {
        const result = await adminPost(route, password, body);
        if (!result.ok) {
          setMessage({ tone: 'error', text: errorText(result.data) || t('access.failed') });
          return null;
        }
        if (success) setMessage({ tone: 'ok', text: success });
        return result.data;
      } catch (error) {
        logger.error('admin', `Request to ${route} failed`, error);
        setMessage({ tone: 'error', text: t('access.failed') });
        return null;
      } finally {
        setBusy(false);
      }
    },
    [password, t]
  );

  const refresh = useCallback(async () => {
    const data = await run('/api/admin/settings', { action: 'status' });
    if (data) apply(data);
  }, [run, apply]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  if (!status || !draft) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t('access.title')}</CardTitle>
          <CardDescription>{message?.text ?? t('access.loading')}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const save = async () => {
    const data = await run('/api/admin/settings', { action: 'update', patch: draft }, t('access.saved'));
    if (data) apply(data);
  };
  const reset = async () => {
    const data = await run('/api/admin/settings', { action: 'reset' }, t('access.resetDone'));
    if (data) apply(data);
  };
  const createToken = async () => {
    const data = await run('/api/admin/tokens', { action: 'create', name: tokenName.trim() });
    if (data && typeof data.secret === 'string') {
      setSecret({ name: tokenName.trim(), value: data.secret });
      setTokenName('');
      await refresh();
    }
  };
  const revokeToken = async (name: string) => {
    if (!window.confirm(t('access.revokeConfirm', { name }))) return;
    const data = await run('/api/admin/tokens', { action: 'revoke', name }, t('access.revoked', { name }));
    if (data) {
      if (secret?.name === name) setSecret(null);
      await refresh();
    }
  };
  const setSurface = (surface: Surface, patch: Partial<Settings[Surface]>) =>
    setDraft({ ...draft, [surface]: { ...draft[surface], ...patch } });

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>{t('access.title')}</CardTitle>
          <CardDescription>
            {status.store.persistent
              ? t('access.storedIn', { path: status.dataDir.path ?? '' })
              : t('access.memoryOnly')}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          {status.warnings.length > 0 && (
            <ul className="list-disc space-y-1 rounded-md border border-amber-500/50 bg-amber-500/10 p-3 pl-8 text-sm">
              {status.warnings.map((warning) => (
                <li key={warning}>{t(WARNING_KEYS[warning])}</li>
              ))}
            </ul>
          )}

          <div className="grid gap-6 md:grid-cols-2">
            {SURFACES.map((surface) => (
              <fieldset key={surface} className="flex flex-col gap-3 rounded-md border p-4">
                <legend className="px-1 font-semibold">{t(surface === 'mcp' ? 'access.mcp' : 'access.api')}</legend>
                <Toggle
                  id={`${surface}-enabled`}
                  label={t('access.enabled')}
                  checked={draft[surface].enabled}
                  onChange={(enabled) => setSurface(surface, { enabled })}
                />
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`${surface}-access`}>{t('access.mode')}</Label>
                  <select
                    id={`${surface}-access`}
                    className="h-10 rounded-md border border-input bg-background px-3 text-sm"
                    value={draft[surface].access}
                    onChange={(event) => setSurface(surface, { access: event.target.value as 'public' | 'token' })}
                  >
                    <option value="public">{t('access.modePublic')}</option>
                    <option value="token">{t('access.modeToken')}</option>
                  </select>
                </div>
                <LimitInputs
                  id={`${surface}-limit`}
                  value={draft[surface].rateLimit}
                  onChange={(rateLimit) => setSurface(surface, { rateLimit })}
                />
                <p className="text-xs text-muted-foreground">
                  {t('access.effective', { mode: status.effective[surface].mode })}
                </p>
              </fieldset>
            ))}

            <fieldset className="flex flex-col gap-3 rounded-md border p-4">
              <legend className="px-1 font-semibold">{t('access.chat')}</legend>
              <Toggle
                id="chat-enabled"
                label={t('access.enabled')}
                checked={draft.chat.enabled}
                onChange={(enabled) => setDraft({ ...draft, chat: { ...draft.chat, enabled } })}
              />
              <LimitInputs
                id="chat-quota"
                value={draft.chat.quota}
                onChange={(quota) => setDraft({ ...draft, chat: { ...draft.chat, quota } })}
              />
              {!status.effective.chat.configured && (
                <p className="text-xs text-muted-foreground">{t('access.chatNotConfigured')}</p>
              )}
            </fieldset>

            <fieldset className="flex flex-col gap-3 rounded-md border p-4">
              <legend className="px-1 font-semibold">{t('access.usage')}</legend>
              <Toggle
                id="usage-enabled"
                label={t('access.enabled')}
                checked={draft.usage.enabled}
                onChange={(enabled) => setDraft({ ...draft, usage: { enabled } })}
              />
              {!status.effective.usage.umamiConfigured && (
                <p className="text-xs text-muted-foreground">{t('access.umamiNotConfigured')}</p>
              )}
            </fieldset>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={save} disabled={busy}>
              {t('access.save')}
            </Button>
            <Button variant="secondary" onClick={reset} disabled={busy}>
              {t('access.reset')}
            </Button>
            <Button variant="ghost" onClick={refresh} disabled={busy}>
              {t('access.refresh')}
            </Button>
            {message && (
              <p className={`text-sm ${message.tone === 'error' ? 'text-red-500' : 'text-green-600'}`} role="status">
                {message.text}
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('access.tokens')}</CardTitle>
          <CardDescription>{t('access.tokensDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {secret && (
            <div className="rounded-md border border-green-600/50 bg-green-600/10 p-3 text-sm">
              <p className="font-medium">{t('access.secretOnce', { name: secret.name })}</p>
              <CopyBox text={secret.value} />
            </div>
          )}
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              createToken();
            }}
          >
            <div className="flex flex-col gap-1">
              <Label htmlFor="token-name">{t('access.tokenName')}</Label>
              <Input
                id="token-name"
                className="w-64"
                maxLength={40}
                pattern="[A-Za-z0-9_.\-]{1,40}"
                value={tokenName}
                onChange={(event) => setTokenName(event.target.value)}
              />
            </div>
            <Button type="submit" disabled={busy || !tokenName.trim()}>
              {t('access.createToken')}
            </Button>
          </form>
          {status.tokens.list.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('access.noToken')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border">
                    <th className="py-2 pr-4">{t('access.tokenName')}</th>
                    <th className="py-2 pr-4">{t('access.source')}</th>
                    <th className="py-2 pr-4">{t('access.created')}</th>
                    <th className="py-2 pr-4">{t('access.lastUsed')}</th>
                    <th className="py-2 pr-4" />
                  </tr>
                </thead>
                <tbody>
                  {status.tokens.list.map((token) => (
                    <tr key={token.name} className="border-b border-border/50">
                      <td className="py-2 pr-4 font-mono text-xs">
                        {token.name}
                        {token.prefix && <span className="ml-2 text-muted-foreground">{token.prefix}…</span>}
                      </td>
                      <td className="py-2 pr-4">
                        <Badge variant="outline">{token.source === 'env' ? 'API_TOKENS' : t('access.sourceAdmin')}</Badge>
                      </td>
                      <td className="py-2 pr-4">{token.createdAt ? new Date(token.createdAt).toLocaleString() : '—'}</td>
                      <td className="py-2 pr-4">{token.lastUsedAt ? new Date(token.lastUsedAt).toLocaleString() : '—'}</td>
                      <td className="py-2 pr-4 text-right">
                        {token.source === 'admin' && (
                          <Button variant="ghost" size="sm" onClick={() => revokeToken(token.name)} disabled={busy}>
                            {t('access.revoke')}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('access.calls')}</CardTitle>
          <CardDescription>
            {t('access.callsDescription', { since: new Date(status.log.startedAt).toLocaleString() })}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6 overflow-x-auto">
          {status.log.counters.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('access.noCall')}</p>
          ) : (
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="py-2 pr-4">{t('access.surface')}</th>
                  <th className="py-2 pr-4">{t('access.name')}</th>
                  <th className="py-2 pr-4">{t('access.count')}</th>
                  <th className="py-2 pr-4">{t('access.errors')}</th>
                  <th className="py-2 pr-4">401/403</th>
                  <th className="py-2 pr-4">429</th>
                  <th className="py-2 pr-4">{t('access.averageMs')}</th>
                </tr>
              </thead>
              <tbody>
                {status.log.counters.map((counter) => (
                  <tr key={`${counter.surface}:${counter.name}`} className="border-b border-border/50">
                    <td className="py-2 pr-4">{counter.surface}</td>
                    <td className="py-2 pr-4 font-mono text-xs">{counter.name}</td>
                    <td className="py-2 pr-4">{counter.calls}</td>
                    <td className="py-2 pr-4">{counter.errors}</td>
                    <td className="py-2 pr-4">{counter.denied}</td>
                    <td className="py-2 pr-4">{counter.limited}</td>
                    <td className="py-2 pr-4">{Math.round(counter.totalDurationMs / counter.calls)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {status.log.recent.length > 0 && (
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="py-2 pr-4">{t('access.time')}</th>
                  <th className="py-2 pr-4">{t('access.surface')}</th>
                  <th className="py-2 pr-4">{t('access.name')}</th>
                  <th className="py-2 pr-4">{t('access.status')}</th>
                  <th className="py-2 pr-4">{t('access.details')}</th>
                </tr>
              </thead>
              <tbody>
                {status.log.recent.map((entry, index) => (
                  <tr key={`${entry.time}-${index}`} className="border-b border-border/50 align-top">
                    <td className="whitespace-nowrap py-2 pr-4">{new Date(entry.time).toLocaleTimeString()}</td>
                    <td className="py-2 pr-4">{entry.kind === 'settings' ? t('access.settingsChange') : entry.surface}</td>
                    <td className="py-2 pr-4 font-mono text-xs">{entry.kind === 'settings' ? entry.action : entry.name}</td>
                    <td className="py-2 pr-4">
                      {entry.kind === 'call' && (
                        <span className={entry.ok ? '' : 'text-red-500'}>
                          {entry.status} · {entry.durationMs} ms
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-4 text-xs [overflow-wrap:anywhere]">{entryLabel(entry)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
