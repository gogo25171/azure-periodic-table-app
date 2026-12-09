'use client';

import { useState, type SVGProps } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from './ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { UsageEvent, trackEvent } from '@/lib/analytics';
import { usePublicSettings } from '@/lib/use-public-settings';
import { prefix } from '@/prefix';
import { useTranslation } from '@/i18n/LanguageContext';

const SERVER_NAME = 'cloud-table';
/** Environment variable the setup commands read the token from, in token mode. */
const TOKEN_VARIABLE = 'CLOUD_TABLE_TOKEN';
const AGENTS = ['Claude Code', 'Codex'] as const;

/** Model Context Protocol logo. */
function McpIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 180 180" fill="none" stroke="currentColor" strokeWidth="11.0667" strokeLinecap="round" {...props}>
      <path d="M23.5996 85.2532L86.2021 22.6507C94.8457 14.0071 108.86 14.0071 117.503 22.6507C126.147 31.2942 126.147 45.3083 117.503 53.9519L70.2254 101.23" />
      <path d="M70.8789 100.578L117.504 53.952C126.148 45.3083 140.163 45.3083 148.806 53.952L149.132 54.278C157.776 62.9216 157.776 76.9357 149.132 85.5792L92.5139 142.198C89.6327 145.079 89.6327 149.75 92.5139 152.631L104.14 164.257" />
      <path d="M101.853 38.3013L55.553 84.6011C46.9094 93.2447 46.9094 107.258 55.553 115.902C64.1966 124.546 78.2106 124.546 86.8543 115.902L133.154 69.6025" />
    </svg>
  );
}

function Snippet({ label, text, copyLabel }: { label: string; text: string; copyLabel: string }) {
  const [copied, setCopied] = useState(false);
  const t = useTranslation();
  return (
    <div className="min-w-0 rounded-lg border">
      <div className="flex items-center justify-between px-3 py-1">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <Button
          variant="ghost"
          size="sm"
          aria-label={copied ? t('mcp.copied') : copyLabel}
          onClick={() => {
            navigator.clipboard.writeText(text).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            });
          }}
        >
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        </Button>
      </div>
      <code className="block whitespace-pre-wrap px-3 pb-3 text-xs [overflow-wrap:anywhere]">{text}</code>
    </div>
  );
}

/**
 * "Connect an agent" button of the top bar: shows how to register the MCP
 * server of this deployment in Claude Code, Codex or VS Code. Hidden unless
 * the MCP switch of the runtime settings is on (MCP_ENABLED, or /admin).
 */
export function ConnectAgent() {
  const [endpoint, setEndpoint] = useState('');
  const t = useTranslation();
  const { mcp } = usePublicSettings();
  if (!mcp.enabled) return null;
  const withToken = mcp.access === 'token';
  const tokenHeader = `"Authorization: Bearer $${TOKEN_VARIABLE}"`;

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) return;
        setEndpoint(new URL(`${prefix}/api/mcp`, window.location.origin).href);
        trackEvent(UsageEvent.mcpSetupOpened);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="secondary" className="ml-2">
          <McpIcon className="mr-2 h-4 w-4" aria-hidden="true" />
          <span>{t('mcp.button')}</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] w-[calc(100%-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('mcp.title')}</DialogTitle>
          <DialogDescription>{t('mcp.description')}</DialogDescription>
        </DialogHeader>
        {withToken && (
          <p className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
            {t('mcp.tokenRequired', { variable: TOKEN_VARIABLE })}
          </p>
        )}
        <Tabs defaultValue={AGENTS[0]} className="min-w-0">
          <TabsList aria-label={t('mcp.chooseAgent')}>
            {AGENTS.map((agent) => (
              <TabsTrigger key={agent} value={agent}>{agent}</TabsTrigger>
            ))}
          </TabsList>
          {AGENTS.map((agent) => {
            const cli = agent === 'Codex' ? 'codex' : 'claude';
            const command =
              agent === 'Codex'
                ? `codex mcp add ${SERVER_NAME} --url ${endpoint}${withToken ? ` --bearer-token-env-var ${TOKEN_VARIABLE}` : ''}`
                : `claude mcp add --transport http ${SERVER_NAME} ${endpoint}${withToken ? ` --header ${tokenHeader}` : ''}`;
            const prompt = t('mcp.prompt', {
              agent,
              check: `${cli} mcp get ${SERVER_NAME}`,
              command,
              server: SERVER_NAME,
            });
            return (
              <TabsContent key={agent} value={agent} className="space-y-3">
                <Snippet label={t('mcp.pasteInto', { agent })} text={prompt} copyLabel={t('mcp.copyPrompt')} />
                <details className="text-sm">
                  <summary className="cursor-pointer py-1 font-medium">{t('mcp.manual')}</summary>
                  <div className="mt-2 space-y-3">
                    <Snippet label={t('mcp.command', { agent })} text={command} copyLabel={t('mcp.copy')} />
                    <Snippet label={t('mcp.serverUrl')} text={endpoint} copyLabel={t('mcp.copy')} />
                    <p>{t('mcp.vscode')}</p>
                  </div>
                </details>
              </TabsContent>
            );
          })}
        </Tabs>
        <p className="text-sm">{t('mcp.tryAsking')}</p>
      </DialogContent>
    </Dialog>
  );
}
