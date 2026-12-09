// src/pages/api/generate.tsx

import { Readable } from 'node:stream';
import type { NextApiRequest, NextApiResponse } from 'next';
import { logger } from '@/lib/logger';
import { UsageEvent } from '@/lib/analytics';
import { clientAddress, visitorKey } from '@/server/chat-quota';
import { rateLimiter, trustedIpHeader } from '@/server/access';
import { anonymizeAddress, callLog, cleanLabel } from '@/server/call-log';
import { getSettings } from '@/server/settings';
import { eventHostname, recordUsage } from '@/server/usage';

/**
 * Proxies a streamed completion from OpenAI to the browser as Server-Sent
 * Events. Uses the runtime `fetch` (Node 18+) rather than an HTTP client
 * dependency.
 */
const handleRequest = async (req: NextApiRequest, res: NextApiResponse) => {
  // Runtime switch of /admin (CHAT_ENABLED, then ENABLE_CHAT, by default).
  const settings = getSettings().chat;
  if (!settings.enabled) return res.status(404).json({ error: 'not-found' });

  if (!process.env.OPENAI_API_KEY) {
    logger.warn('chat', 'OPENAI_API_KEY is missing, refusing the request');
    return res.status(503).json({ error: 'not-configured' });
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'method-not-allowed' });
  }

  // Counted before calling OpenAI, so a refused question costs nothing.
  const started = Date.now();
  const address = clientAddress(req.headers, req.socket.remoteAddress, trustedIpHeader());
  const quota = rateLimiter().consume('chat', visitorKey(address), settings.quota);
  callLog().record({
    surface: 'chat',
    name: 'question',
    client: cleanLabel(req.headers['user-agent']),
    ip: anonymizeAddress(address),
    status: quota.allowed ? 200 : 429,
    ok: quota.allowed,
    durationMs: Date.now() - started,
  });
  void recordUsage([{ name: quota.allowed ? UsageEvent.chatQuestion : UsageEvent.chatQuotaReached }], {
    hostname: eventHostname(process.env.NEXT_PUBLIC_SITE_URL, req.headers.host),
    url: '/api/generate',
  });
  if (!quota.allowed) {
    logger.info('chat', `Quota reached, retry in ${quota.retryAfterSeconds}s`);
    res.setHeader('Retry-After', String(quota.retryAfterSeconds));
    return res.status(429).json({ error: 'quota', retryAfter: quota.retryAfterSeconds });
  }

  try {
    const openaiResponse = await fetch(
      'https://api.openai.com/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(req.body),
      }
    );

    if (!openaiResponse.ok || !openaiResponse.body) {
      logger.error(
        'chat',
        `OpenAI answered ${openaiResponse.status} ${openaiResponse.statusText}`
      );
      return res.status(502).json({ error: 'Request failed' });
    }

    // Set headers to enable Server-Sent Events (SSE)
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    // Pipe the OpenAI response stream directly to the client
    const stream = Readable.fromWeb(openaiResponse.body as any);
    stream.on('error', (error) => {
      logger.error('chat', 'Error while streaming the OpenAI response', error);
      res.end();
    });
    stream.pipe(res);
  } catch (error) {
    logger.error('chat', 'The OpenAI request failed', error);
    res.status(500).json({ error: 'Request failed' });
  }
};

export default handleRequest;
