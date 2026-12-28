import 'dotenv/config';
import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { performance } from 'perf_hooks';
import { GoogleGenAI } from '@google/genai';

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const isProd = process.env.NODE_ENV === 'production';

// Allowed public Gemini models that do not require paid-only billing flow
const ALLOWED_GEMINI_MODELS = new Set(['gemini-helium', 'gemini-3.5-flash-lite']);

const DEFAULT_PROVIDER_HOSTS = new Set([
  'api.groq.com',
  'openrouter.ai',
  'api.openai.com',
  'api.anthropic.com',
  'api.deepseek.com',
  'api.mistral.ai',
  'api.together.xyz',
  'api.fireworks.ai',
  'api.devin.ai',
  'generativelanguage.googleapis.com',
]);

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function isPrivateOrBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  // IPv4 private/loopback/link-local ranges
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  // IPv6 private/link-local prefixes
  if (h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:')) return true;
  return false;
}

function validateOutboundHttpsUrl(rawUrl: string, allowCustomPublicHttps = false): { url?: URL; error?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { error: 'Enter a valid HTTPS URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { error: 'Only HTTPS endpoints are permitted through the server proxy.' };
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    return { error: 'Private, loopback, and link-local hosts are blocked for safety.' };
  }
  if (!allowCustomPublicHttps && !DEFAULT_PROVIDER_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { error: `Host "${parsed.hostname}" is not in the default provider allowlist.` };
  }
  return { url: parsed };
}

function extractUpstreamStatus(err: unknown): { status: number; message: string } {
  const e = err as { status?: number; statusCode?: number; message?: string; code?: number };
  const rawStatus = Number(e?.status ?? e?.statusCode ?? e?.code);
  const status = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;
  const message = typeof e?.message === 'string' && e.message.trim()
    ? e.message.trim().slice(0, 400)
    : 'Upstream provider request failed.';
  return { status, message };
}

function extractUsage(interaction: unknown): { inputTokens: number; outputTokens: number; totalTokens: number } | null {
  const i = interaction as {
    usage?: {
      total_input_tokens?: number;
      total_output_tokens?: number;
      total_tokens?: number;
      input_tokens?: number;
      output_tokens?: number;
    };
  };
  const u = i?.usage;
  if (!u) return null;
  const inputTokens = Number(u.total_input_tokens ?? u.input_tokens ?? 0);
  const outputTokens = Number(u.total_output_tokens ?? u.output_tokens ?? 0);
  const totalTokens = Number(u.total_tokens ?? inputTokens + outputTokens);
  if (!Number.isFinite(totalTokens)) return null;
  return { inputTokens, outputTokens, totalTokens };
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // Baseline security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Real server health check (never exposes key value)
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      nodeVersion: process.version,
      uptimeSec: Math.round(process.uptime()),
      timestamp: Date.now(),
    });
  });

  // Real server-side Gemini Interactions endpoint (supports standard JSON & SSE streaming)
  app.post('/api/gemini/generate', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Server Gemini key is not configured. Check Settings > Secrets.',
        code: 'MISSING_GEMINI_KEY',
      });
      return;
    }

    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const systemInstruction =
      typeof req.body?.systemInstruction === 'string' ? req.body.systemInstruction.trim() : undefined;
    const requestedModel =
      typeof req.body?.model === 'string' && ALLOWED_GEMINI_MODELS.has(req.body.model)
        ? req.body.model
        : 'gemini-helium';
    const wantStream = req.body?.stream === true;
    const thinkingLevel =
      req.body?.thinkingLevel === 'minimal' ||
      req.body?.thinkingLevel === 'low' ||
      req.body?.thinkingLevel === 'medium' ||
      req.body?.thinkingLevel === 'high'
        ? req.body.thinkingLevel
        : undefined;
    const jsonSchema =
      req.body?.jsonSchema && typeof req.body.jsonSchema === 'object' ? req.body.jsonSchema : undefined;

    if (!prompt || prompt.length > 32_000) {
      res.status(400).json({ error: 'Provide a prompt between 1 and 32,000 characters.' });
      return;
    }

    const t0 = performance.now();

    if (wantStream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const writeEvent = (event: string, data: unknown) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      try {
        const stream = await ai.interactions.create({
          model: requestedModel,
          input: prompt,
          system_instruction: systemInstruction,
          generation_config: thinkingLevel ? { thinking_level: thinkingLevel } : undefined,
          stream: true,
          store: false,
        });

        let firstTokenMs: number | null = null;
        let fullText = '';
        let usage: ReturnType<typeof extractUsage> = null;

        for await (const event of stream) {
          if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
            if (firstTokenMs === null) {
              firstTokenMs = Math.round(performance.now() - t0);
            }
            fullText += event.delta.text;
            writeEvent('delta', { text: event.delta.text, firstTokenMs });
          } else if (event.event_type === 'interaction.completed') {
            usage = extractUsage((event as { interaction?: unknown }).interaction);
          }
        }

        const totalMs = Math.round(performance.now() - t0);
        writeEvent('done', {
          model: requestedModel,
          latencyMs: totalMs,
          firstTokenMs: firstTokenMs ?? totalMs,
          usage,
          charCount: fullText.length,
        });
        res.end();
      } catch (err) {
        const { status, message } = extractUpstreamStatus(err);
        writeEvent('error', { status, message });
        res.end();
      }
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        model: requestedModel,
        input: prompt,
        system_instruction: systemInstruction,
        generation_config: thinkingLevel ? { thinking_level: thinkingLevel } : undefined,
        response_format: jsonSchema
          ? { type: 'text', mime_type: 'application/json', schema: jsonSchema }
          : undefined,
        store: false,
      });

      const latencyMs = Math.round(performance.now() - t0);
      const usage = extractUsage(interaction);
      res.json({
        ok: true,
        model: requestedModel,
        outputText: interaction.output_text ?? '',
        latencyMs,
        usage,
        timestamp: Date.now(),
      });
    } catch (err) {
      const { status, message } = extractUpstreamStatus(err);
      res.status(status).json({ error: message, status });
    }
  });

  // Real Skill Scout web discovery via Gemini Search Grounding (zero canned skills!)
  app.post('/api/scout', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Live web skill discovery requires the server Gemini key (Settings > Secrets).',
        code: 'MISSING_GEMINI_KEY',
      });
      return;
    }

    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    if (!query || query.length > 2000) {
      res.status(400).json({ error: 'Provide a short search query (1–2,000 characters).' });
      return;
    }

    const t0 = performance.now();
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: `Find 3 concise, up-to-date engineering best practices and official documentation references for building: "${query}". Summarize each practice in 1 short sentence with actionable bullet points.`,
        tools: [{ type: 'google_search' }],
        store: false,
      });

      const sourcesMap = new Map<string, { url: string; title?: string }>();
      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url) {
                  // Only expose safe http/https citation links
                  if (/^https?:\/\//i.test(ann.url) && !sourcesMap.has(ann.url)) {
                    sourcesMap.set(ann.url, { url: ann.url, title: ann.title });
                  }
                }
              }
            }
          }
        }
      }

      const latencyMs = Math.round(performance.now() - t0);
      res.json({
        ok: true,
        query,
        summary: interaction.output_text ?? '',
        sources: Array.from(sourcesMap.values()).slice(0, 6),
        latencyMs,
        usage: extractUsage(interaction),
        timestamp: Date.now(),
      });
    } catch (err) {
      const { status, message } = extractUpstreamStatus(err);
      res.status(status).json({ error: message, status });
    }
  });

  // Strict SSRF-hardened server proxy for user-connected third-party provider keys
  // Never logs or persists Authorization headers or API keys
  app.post('/api/provider/proxy', async (req: Request, res: Response) => {
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
    const method = req.body?.method === 'GET' ? 'GET' : 'POST';
    const allowCustom = req.body?.allowCustomHttps === true;
    const rawHeaders = req.body?.headers && typeof req.body.headers === 'object' ? req.body.headers : {};
    const bodyPayload = req.body?.body;

    const checked = validateOutboundHttpsUrl(endpoint, allowCustom);
    if (!checked.url) {
      res.status(400).json({ error: checked.error });
      return;
    }

    const forwardHeaders: Record<string, string> = {
      Accept: 'application/json',
    };
    const allowedHeaderNames = new Set([
      'authorization',
      'content-type',
      'x-api-key',
      'anthropic-version',
      'http-referer',
      'x-title',
    ]);
    for (const [k, v] of Object.entries(rawHeaders)) {
      if (typeof v === 'string' && allowedHeaderNames.has(k.toLowerCase())) {
        forwardHeaders[k] = v;
      }
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    const t0 = performance.now();

    try {
      const upstream = await fetch(checked.url.toString(), {
        method,
        headers: forwardHeaders,
        body: method === 'POST' && bodyPayload !== undefined ? JSON.stringify(bodyPayload) : undefined,
        signal: controller.signal,
        redirect: 'error',
      });

      const latencyMs = Math.round(performance.now() - t0);
      const rateLimitHeaders: Record<string, string> = {};
      upstream.headers.forEach((value, key) => {
        const lk = key.toLowerCase();
        if (
          lk === 'retry-after' ||
          lk.startsWith('x-ratelimit-') ||
          lk.startsWith('anthropic-ratelimit-') ||
          lk.startsWith('openai-')
        ) {
          rateLimitHeaders[lk] = value;
        }
      });

      const text = await upstream.text();
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text.slice(0, 8000);
      }

      res.status(upstream.status).json({
        ok: upstream.ok,
        status: upstream.status,
        latencyMs,
        rateLimitHeaders,
        data: parsed,
      });
    } catch (err) {
      const isAbort = (err as { name?: string })?.name === 'AbortError';
      res.status(isAbort ? 504 : 502).json({
        ok: false,
        status: isAbort ? 504 : 502,
        error: isAbort ? 'Provider request timed out after 30s.' : 'Unable to reach provider endpoint.',
      });
    } finally {
      clearTimeout(timeout);
    }
  });

  // Safe HTTPS raw SKILL.md fetcher (SSRF-hardened, 128KB cap)
  app.post('/api/skills/fetch', async (req: Request, res: Response) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const checked = validateOutboundHttpsUrl(rawUrl, true);
    if (!checked.url) {
      res.status(400).json({ error: checked.error });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const upstream = await fetch(checked.url.toString(), {
        method: 'GET',
        headers: { Accept: 'text/markdown, text/plain;q=0.9' },
        signal: controller.signal,
        redirect: 'error',
      });
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: `Could not fetch skill file (HTTP ${upstream.status}).` });
        return;
      }
      const text = await upstream.text();
      if (text.length > 131_072) {
        res.status(413).json({ error: 'Skill file exceeds the 128 KB size limit.' });
        return;
      }
      res.json({ ok: true, url: checked.url.toString(), content: text });
    } catch (err) {
      const isAbort = (err as { name?: string })?.name === 'AbortError';
      res.status(isAbort ? 504 : 502).json({
        error: isAbort ? 'Fetching skill URL timed out.' : 'Unable to download skill file from that URL.',
      });
    } finally {
      clearTimeout(timeout);
    }
  });

  // Mount Vite middleware in dev, static dist in prod
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, HOST, () => {
    console.log(`QuantaPool server running on http://localhost:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start QuantaPool server:', err);
  process.exit(1);
});
