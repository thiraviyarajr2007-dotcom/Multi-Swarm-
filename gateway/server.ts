import http, { IncomingMessage, ServerResponse } from 'node:http';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ConnectedAccount, ProviderGroupId } from '../src/engine/quotaMath.ts';
import { DEFAULT_PRE_SWITCH_PCT } from '../src/engine/predictiveScheduler.ts';
import { runDlpFirewall } from '../src/engine/securityFirewall.ts';
import {
  GatewayKeyRecord,
  hashGatewayKey,
  recordGatewayKeyUsage,
  verifyGatewayRequestAuth,
} from './keyManager.ts';
import { listGatewayModels, resolveGatewayModelRoute } from './modelRouter.ts';

export interface GatewayChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | Array<{ type?: string; text?: string }>;
}

export interface GatewayInvokeOutput {
  ok: boolean;
  status: number;
  outputText: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  latencyMs: number;
  error?: string;
}

export type GatewayAccountInvoker = (params: {
  account: ConnectedAccount;
  messages: Array<{ role: string; content: string }>;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}) => Promise<GatewayInvokeOutput>;

export interface GatewayServerOptions {
  host?: string;
  port?: number;
  mode?: 'local-companion' | 'remote-proxy';
  accounts?: ConnectedAccount[];
  keys?: GatewayKeyRecord[];
  /** Optional map of account.id -> upstream provider API key (kept strictly in server RAM). */
  providerSecrets?: Map<string, string>;
  allowedOrigins?: string[];
  preSwitchPct?: number;
  privacyShield?: boolean;
  maxBodyBytes?: number;
  /** Optional custom invoker for automated testing (never used in production runtime). */
  customInvoker?: GatewayAccountInvoker;
}

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 8787;
const DEFAULT_MAX_BODY_BYTES = 1_048_576; // 1 MB
const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

/**
 * Explicit allowlist of upstream provider hosts to prevent SSRF.
 */
const ALLOWED_UPSTREAM_HTTPS_HOSTS = new Set<string>([
  'generativelanguage.googleapis.com',
  'api.groq.com',
  'openrouter.ai',
  'api.openai.com',
  'api.anthropic.com',
  'api.deepseek.com',
  'api.mistral.ai',
  'api.fireworks.ai',
  'api.together.xyz',
]);

function isAllowedUpstreamUrl(rawUrl: string, group: ProviderGroupId): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (group === 'ollama') {
      return (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
      );
    }
    return parsed.protocol === 'https:' && ALLOWED_UPSTREAM_HTTPS_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function normalizeMessageText(content: GatewayChatMessage['content']): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

function makeEnvAccount(params: {
  id: string;
  name: string;
  group: ProviderGroupId;
  groupLabel: string;
  model: string;
  endpoint: string;
  cap5hTokens?: number;
}): ConnectedAccount {
  return {
    id: params.id,
    name: params.name,
    group: params.group,
    groupLabel: params.groupLabel,
    model: params.model,
    endpoint: params.endpoint,
    emailOrHint: 'Configured via gateway environment',
    secretRefId: null,
    enabled: true,
    pinned: false,
    status: 'ready',
    lastError: null,
    lastLatencyMs: null,
    cooldownUntil: null,
    cap5hTokens: params.cap5hTokens ?? 0,
    cap8hTokens: 0,
    capDailyTokens: 0,
    capWeeklyTokens: 0,
    capDailyRequests: 0,
    usageEvents: [],
    rateLimitHeaders: null,
    authMode: 'api-key',
    createdAt: Date.now(),
  };
}

/**
 * Loads real connected accounts solely from environment variables (zero mock/fake accounts).
 */
export function loadEnvGatewayAccounts(): {
  accounts: ConnectedAccount[];
  providerSecrets: Map<string, string>;
} {
  const accounts: ConnectedAccount[] = [];
  const providerSecrets = new Map<string, string>();

  const register = (
    envVar: string,
    id: string,
    name: string,
    group: ProviderGroupId,
    groupLabel: string,
    model: string,
    endpoint: string
  ) => {
    const val = process.env[envVar]?.trim();
    if (!val) return;
    accounts.push(makeEnvAccount({ id, name, group, groupLabel, model, endpoint }));
    providerSecrets.set(id, val);
  };

  register(
    'GEMINI_API_KEY',
    'env-google-primary',
    'Google Gemini (Env)',
    'google',
    'Google Gemini',
    process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash',
    'https://generativelanguage.googleapis.com'
  );
  register(
    'GROQ_API_KEY',
    'env-groq-primary',
    'Groq (Env)',
    'groq',
    'Groq',
    process.env.GROQ_MODEL?.trim() || 'llama-3.3-70b-versatile',
    'https://api.groq.com/openai/v1/chat/completions'
  );
  register(
    'OPENROUTER_API_KEY',
    'env-openrouter-primary',
    'OpenRouter (Env)',
    'openrouter',
    'OpenRouter',
    process.env.OPENROUTER_MODEL?.trim() || 'qwen/qwen-2.5-coder-32b-instruct',
    'https://openrouter.ai/api/v1/chat/completions'
  );
  register(
    'OPENAI_API_KEY',
    'env-openai-primary',
    'OpenAI (Env)',
    'openai',
    'OpenAI / ChatGPT',
    process.env.OPENAI_MODEL?.trim() || 'gpt-4.1-mini',
    'https://api.openai.com/v1/chat/completions'
  );
  register(
    'ANTHROPIC_API_KEY',
    'env-anthropic-primary',
    'Anthropic (Env)',
    'anthropic',
    'Anthropic / Claude',
    process.env.ANTHROPIC_MODEL?.trim() || 'claude-3-7-sonnet-latest',
    'https://api.anthropic.com/v1/messages'
  );
  register(
    'DEEPSEEK_API_KEY',
    'env-deepseek-primary',
    'DeepSeek (Env)',
    'deepseek',
    'DeepSeek',
    process.env.DEEPSEEK_MODEL?.trim() || 'deepseek-chat',
    'https://api.deepseek.com/v1/chat/completions'
  );
  register(
    'MISTRAL_API_KEY',
    'env-mistral-primary',
    'Mistral (Env)',
    'mistral',
    'Mistral',
    process.env.MISTRAL_MODEL?.trim() || 'codestral-latest',
    'https://api.mistral.ai/v1/chat/completions'
  );
  register(
    'FIREWORKS_API_KEY',
    'env-fireworks-primary',
    'Fireworks AI (Env)',
    'fireworks',
    'Fireworks AI',
    process.env.FIREWORKS_MODEL?.trim() || 'accounts/fireworks/models/llama-v3p3-70b-instruct',
    'https://api.fireworks.ai/inference/v1/chat/completions'
  );
  register(
    'TOGETHER_API_KEY',
    'env-together-primary',
    'Together AI (Env)',
    'together',
    'Together AI',
    process.env.TOGETHER_MODEL?.trim() || 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    'https://api.together.xyz/v1/chat/completions'
  );

  const ollamaHost = process.env.OLLAMA_HOST?.trim();
  if (ollamaHost) {
    const clean = ollamaHost.replace(/\/+$/, '');
    const endpoint = `${clean}/api/chat`;
    if (isAllowedUpstreamUrl(endpoint, 'ollama')) {
      accounts.push(
        makeEnvAccount({
          id: 'env-ollama-local',
          name: 'Ollama (Local)',
          group: 'ollama',
          groupLabel: 'Ollama (Local Device)',
          model: process.env.OLLAMA_MODEL?.trim() || 'qwen2.5-coder:7b',
          endpoint,
        })
      );
    }
  }

  return { accounts, providerSecrets };
}

/**
 * Loads authorized key hash records from GATEWAY_KEYS_FILE or GATEWAY_KEY_HASHES.
 * Zero plaintext keys are ever read or stored.
 */
export async function loadEnvGatewayKeys(): Promise<GatewayKeyRecord[]> {
  const keys: GatewayKeyRecord[] = [];
  const nowMs = Date.now();
  const dateStamp = new Date(nowMs).toISOString().slice(0, 10);

  const keysFile = process.env.GATEWAY_KEYS_FILE?.trim();
  if (keysFile && fs.existsSync(keysFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(keysFile, 'utf8'));
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item.keyHash === 'string' && /^[a-f0-9]{64}$/i.test(item.keyHash)) {
            keys.push({
              ...item,
              keyHash: item.keyHash.toLowerCase(),
            } as GatewayKeyRecord);
          }
        }
      }
    } catch {
      // Ignore malformed optional file
    }
  }

  const rawHashes = process.env.GATEWAY_KEY_HASHES?.trim();
  if (rawHashes) {
    rawHashes
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => /^[a-f0-9]{64}$/.test(s))
      .forEach((digest, idx) => {
        if (keys.some((k) => k.keyHash === digest)) return;
        keys.push({
          id: `env-hash-${idx + 1}`,
          label: `Gateway Key #${idx + 1}`,
          prefix: 'sk-swarm-••••',
          keyHash: digest,
          scope: 'swarm-execute',
          status: 'active',
          allowedModels: ['*'],
          expiresAt: null,
          dailyTokenBudget: null,
          dailyRequestBudget: null,
          createdAt: nowMs,
          lastUsedAt: null,
          rotatedFromId: null,
          dailyWindowDate: dateStamp,
          requestsToday: 0,
          tokensToday: 0,
          totalRequests: 0,
          totalTokens: 0,
          accountSwitches: 0,
        });
      });
  }

  // Optional one-shot bootstrap hash from GATEWAY_BOOTSTRAP_KEY (hashed immediately, plaintext discarded)
  const bootstrapKey = process.env.GATEWAY_BOOTSTRAP_KEY?.trim();
  if (bootstrapKey && bootstrapKey.startsWith('sk-swarm-')) {
    const digest = await hashGatewayKey(bootstrapKey);
    if (!keys.some((k) => k.keyHash === digest)) {
      keys.push({
        id: 'env-bootstrap-key',
        label: 'Environment Bootstrap Key',
        prefix: `sk-swarm-${bootstrapKey.slice('sk-swarm-'.length, 'sk-swarm-'.length + 4)}…`,
        keyHash: digest,
        scope: 'swarm-execute',
        status: 'active',
        allowedModels: ['*'],
        expiresAt: null,
        dailyTokenBudget: null,
        dailyRequestBudget: null,
        createdAt: nowMs,
        lastUsedAt: null,
        rotatedFromId: null,
        dailyWindowDate: dateStamp,
        requestsToday: 0,
        tokensToday: 0,
        totalRequests: 0,
        totalTokens: 0,
        accountSwitches: 0,
      });
    }
  }

  return keys;
}

async function defaultUpstreamInvoke(
  providerSecrets: Map<string, string>,
  params: Parameters<GatewayAccountInvoker>[0]
): Promise<GatewayInvokeOutput> {
  const { account, messages, temperature, maxTokens, signal } = params;
  const startedAt = Date.now();
  const apiKey = providerSecrets.get(account.id) || '';

  if (account.group !== 'ollama' && !apiKey) {
    return {
      ok: false,
      status: 401,
      outputText: '',
      model: account.model,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      latencyMs: Date.now() - startedAt,
      error: `Missing API credential for ${account.name}.`,
    };
  }

  if (account.group === 'google') {
    const model = encodeURIComponent(account.model || 'gemini-2.5-flash');
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    if (!isAllowedUpstreamUrl(url, 'google')) {
      return {
        ok: false,
        status: 400,
        outputText: '',
        model: account.model,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        latencyMs: Date.now() - startedAt,
        error: 'Blocked disallowed upstream host.',
      };
    }

    const systemParts = messages
      .filter((m) => m.role === 'system')
      .map((m) => ({ text: m.content }));
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          ...(systemParts.length > 0 ? { systemInstruction: { parts: systemParts } } : {}),
          contents: contents.length > 0 ? contents : [{ role: 'user', parts: [{ text: '' }] }],
          generationConfig: {
            ...(typeof temperature === 'number' ? { temperature } : {}),
            ...(typeof maxTokens === 'number' ? { maxOutputTokens: maxTokens } : {}),
          },
        }),
        signal,
      });
      const json = (await res.json().catch(() => ({}))) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          totalTokenCount?: number;
        };
        error?: { message?: string };
      };
      const text =
        json.candidates?.[0]?.content?.parts
          ?.map((p) => p.text ?? '')
          .join('') ?? '';
      const inTok = Number(json.usageMetadata?.promptTokenCount ?? 0);
      const outTok = Number(json.usageMetadata?.candidatesTokenCount ?? 0);
      const totTok = Number(json.usageMetadata?.totalTokenCount ?? inTok + outTok);
      return {
        ok: res.ok,
        status: res.status,
        outputText: text,
        model: account.model,
        inputTokens: inTok,
        outputTokens: outTok,
        totalTokens: totTok,
        latencyMs: Date.now() - startedAt,
        error: res.ok ? undefined : json.error?.message || `Gemini returned HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        status: 502,
        outputText: '',
        model: account.model,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        latencyMs: Date.now() - startedAt,
        error: err instanceof Error ? err.message : 'Upstream network error',
      };
    }
  }

  if (account.group === 'anthropic') {
    const url = 'https://api.anthropic.com/v1/messages';
    const systemText = messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n');
    const anthropicMsgs = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      }));
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: account.model,
          max_tokens: maxTokens ?? 2048,
          ...(systemText ? { system: systemText } : {}),
          ...(typeof temperature === 'number' ? { temperature } : {}),
          messages: anthropicMsgs,
        }),
        signal,
      });
      const json = (await res.json().catch(() => ({}))) as {
        content?: Array<{ text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
        error?: { message?: string };
      };
      const text = (json.content ?? []).map((c) => c.text ?? '').join('');
      const inTok = Number(json.usage?.input_tokens ?? 0);
      const outTok = Number(json.usage?.output_tokens ?? 0);
      return {
        ok: res.ok,
        status: res.status,
        outputText: text,
        model: account.model,
        inputTokens: inTok,
        outputTokens: outTok,
        totalTokens: inTok + outTok,
        latencyMs: Date.now() - startedAt,
        error: res.ok ? undefined : json.error?.message || `Anthropic returned HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        status: 502,
        outputText: '',
        model: account.model,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        latencyMs: Date.now() - startedAt,
        error: err instanceof Error ? err.message : 'Upstream network error',
      };
    }
  }

  if (account.group === 'ollama') {
    const endpoint = account.endpoint || 'http://127.0.0.1:11434/api/chat';
    if (!isAllowedUpstreamUrl(endpoint, 'ollama')) {
      return {
        ok: false,
        status: 400,
        outputText: '',
        model: account.model,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        latencyMs: Date.now() - startedAt,
        error: 'Local Ollama endpoint must use localhost or 127.0.0.1.',
      };
    }
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: account.model, stream: false, messages }),
        signal,
      });
      const json = (await res.json().catch(() => ({}))) as {
        message?: { content?: string };
        prompt_eval_count?: number;
        eval_count?: number;
        error?: string;
      };
      const inTok = Number(json.prompt_eval_count ?? 0);
      const outTok = Number(json.eval_count ?? 0);
      return {
        ok: res.ok,
        status: res.status,
        outputText: json.message?.content ?? '',
        model: account.model,
        inputTokens: inTok,
        outputTokens: outTok,
        totalTokens: inTok + outTok,
        latencyMs: Date.now() - startedAt,
        error: res.ok ? undefined : json.error || `Ollama returned HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        status: 502,
        outputText: '',
        model: account.model,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        latencyMs: Date.now() - startedAt,
        error: err instanceof Error ? err.message : 'Ollama unreachable',
      };
    }
  }

  // OpenAI-compatible upstream (Groq, OpenRouter, OpenAI, DeepSeek, Mistral, Fireworks, Together)
  if (!isAllowedUpstreamUrl(account.endpoint, account.group)) {
    return {
      ok: false,
      status: 400,
      outputText: '',
      model: account.model,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      latencyMs: Date.now() - startedAt,
      error: `Blocked disallowed upstream endpoint host for ${account.groupLabel}.`,
    };
  }

  try {
    const res = await fetch(account.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: account.model,
        messages,
        stream: false,
        ...(typeof temperature === 'number' ? { temperature } : {}),
        ...(typeof maxTokens === 'number' ? { max_tokens: maxTokens } : {}),
      }),
      signal,
    });
    const json = (await res.json().catch(() => ({}))) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      error?: { message?: string };
    };
    const inTok = Number(json.usage?.prompt_tokens ?? 0);
    const outTok = Number(json.usage?.completion_tokens ?? 0);
    const totTok = Number(json.usage?.total_tokens ?? inTok + outTok);
    return {
      ok: res.ok,
      status: res.status,
      outputText: json.choices?.[0]?.message?.content ?? '',
      model: account.model,
      inputTokens: inTok,
      outputTokens: outTok,
      totalTokens: totTok,
      latencyMs: Date.now() - startedAt,
      error: res.ok ? undefined : json.error?.message || `${account.groupLabel} returned HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      outputText: '',
      model: account.model,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : 'Upstream network error',
    };
  }
}

function sendJson(res: ServerResponse, status: number, payload: unknown, extraHeaders?: Record<string, string>) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function applyAllowlistedCors(req: IncomingMessage, res: ServerResponse, allowedOrigins: Set<string>): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser tools (curl, SDKs, Cursor, Cline) have no Origin header
  if (allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    return true;
  }
  return false;
}

function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        resolve({ ok: false, status: 413, error: 'Request payload too large (max 1 MB).' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const parsed = raw ? JSON.parse(raw) : {};
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          resolve({ ok: false, status: 400, error: 'Expected a JSON object body.' });
          return;
        }
        resolve({ ok: true, data: parsed as Record<string, unknown> });
      } catch {
        resolve({ ok: false, status: 400, error: 'Invalid JSON request body.' });
      }
    });

    req.on('error', () => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, status: 400, error: 'Failed to read request body.' });
    });
  });
}

function chunkTextForSse(text: string, maxChunkSize = 96): string[] {
  if (!text) return [];
  const parts: string[] = [];
  for (let i = 0; i < text.length; i += maxChunkSize) {
    parts.push(text.slice(i, i + maxChunkSize));
  }
  return parts;
}

export function createGatewayServer(options: GatewayServerOptions = {}) {
  const host = options.host ?? process.env.GATEWAY_HOST?.trim() ?? DEFAULT_HOST;
  const port = options.port ?? (Number(process.env.GATEWAY_PORT) || DEFAULT_PORT);
  const mode = options.mode ?? (host === '127.0.0.1' || host === 'localhost' ? 'local-companion' : 'remote-proxy');
  const preSwitchPct = options.preSwitchPct ?? DEFAULT_PRE_SWITCH_PCT;
  const privacyShield = options.privacyShield ?? true;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

  const accounts: ConnectedAccount[] = options.accounts ? [...options.accounts] : [];
  const keys: GatewayKeyRecord[] = options.keys ? options.keys.map((k) => ({ ...k })) : [];
  const providerSecrets = options.providerSecrets ?? new Map<string, string>();
  const invoker: GatewayAccountInvoker =
    options.customInvoker ?? ((params) => defaultUpstreamInvoke(providerSecrets, params));

  const envOrigins = (process.env.GATEWAY_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowedOrigins = new Set<string>([
    ...DEFAULT_ALLOWED_ORIGINS,
    ...(options.allowedOrigins ?? []),
    ...envOrigins,
  ]);

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${host}:${port}`);
    const pathname = reqUrl.pathname.replace(/\/+$/, '') || '/';
    const method = (req.method || 'GET').toUpperCase();

    const originAllowed = applyAllowlistedCors(req, res, allowedOrigins);
    if (method === 'OPTIONS') {
      if (!originAllowed) {
        sendJson(res, 403, { error: { message: 'Origin not allowed by gateway CORS policy.' } });
        return;
      }
      res.writeHead(204);
      res.end();
      return;
    }

    // 1. Public, secret-free health endpoint
    if (method === 'GET' && (pathname === '/health' || pathname === '/v1/health')) {
      sendJson(res, 200, {
        ok: true,
        service: 'quantapool-gateway',
        mode,
        privacyShield,
        preSwitchPct,
        connectedAccounts: accounts.filter((a) => a.enabled).length,
        activeKeys: keys.filter((k) => k.status === 'active').length,
      });
      return;
    }

    // Disallow unallowlisted browser origins on authenticated routes
    if (!originAllowed) {
      sendJson(res, 403, {
        error: { message: 'Origin is not permitted to call authenticated gateway endpoints.' },
      });
      return;
    }

    // 2. GET /v1/models
    if (method === 'GET' && pathname === '/v1/models') {
      const auth = await verifyGatewayRequestAuth({
        authHeader: req.headers.authorization,
        keys,
        requiredScope: 'read-only',
      });
      if (!auth.ok) {
        sendJson(res, auth.status, { error: { message: auth.error, type: 'auth_error' } });
        return;
      }
      sendJson(res, 200, listGatewayModels(accounts));
      return;
    }

    // 3. GET /v1/usage
    if (method === 'GET' && pathname === '/v1/usage') {
      const auth = await verifyGatewayRequestAuth({
        authHeader: req.headers.authorization,
        keys,
        requiredScope: 'read-only',
      });
      if (!auth.ok || !auth.keyRecord) {
        sendJson(res, auth.status, { error: { message: auth.error, type: 'auth_error' } });
        return;
      }
      const k = auth.keyRecord;
      sendJson(res, 200, {
        object: 'usage',
        key: {
          id: k.id,
          label: k.label,
          prefix: k.prefix,
          scope: k.scope,
          status: k.status,
          dailyWindowDate: k.dailyWindowDate,
          requestsToday: k.requestsToday,
          tokensToday: k.tokensToday,
          dailyRequestBudget: k.dailyRequestBudget,
          dailyTokenBudget: k.dailyTokenBudget,
          totalRequests: k.totalRequests,
          totalTokens: k.totalTokens,
          accountSwitches: k.accountSwitches,
          lastUsedAt: k.lastUsedAt,
        },
        pool: {
          connectedAccounts: accounts.filter((a) => a.enabled).length,
          readyAccounts: accounts.filter((a) => a.enabled && a.status !== 'cooling').length,
          providers: Array.from(new Set(accounts.filter((a) => a.enabled).map((a) => a.group))),
        },
      });
      return;
    }

    // 4. POST /v1/chat/completions
    if (method === 'POST' && pathname === '/v1/chat/completions') {
      const bodyResult = await readJsonBody(req, maxBodyBytes);
      if (!bodyResult.ok) {
        sendJson(res, bodyResult.status, { error: { message: bodyResult.error, type: 'invalid_request_error' } });
        return;
      }

      const body = bodyResult.data;
      const requestedModel = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : 'swarm/auto';
      const wantStream = Boolean(body.stream);
      const temperature = typeof body.temperature === 'number' ? body.temperature : undefined;
      const maxTokens = typeof body.max_tokens === 'number' ? body.max_tokens : undefined;

      const auth = await verifyGatewayRequestAuth({
        authHeader: req.headers.authorization,
        keys,
        requiredScope: 'swarm-execute',
        requestedModel,
      });
      if (!auth.ok || !auth.keyRecord) {
        sendJson(res, auth.status, { error: { message: auth.error, type: 'auth_error' } });
        return;
      }

      const rawMessages = Array.isArray(body.messages) ? (body.messages as GatewayChatMessage[]) : [];
      if (rawMessages.length === 0) {
        sendJson(res, 400, {
          error: { message: 'messages array must contain at least one message.', type: 'invalid_request_error' },
        });
        return;
      }

      // Apply Privacy Shield (DLP) before dispatching to any upstream LLM
      let privacyRedactedCount = 0;
      const safeMessages = rawMessages.map((msg) => {
        const text = normalizeMessageText(msg.content);
        const dlp = runDlpFirewall(text, privacyShield);
        privacyRedactedCount += dlp.totalRedacted;
        return {
          role: msg.role || 'user',
          content: dlp.sanitizedText,
        };
      });

      const lastUserPrompt =
        [...safeMessages].reverse().find((m) => m.role === 'user')?.content ??
        safeMessages[safeMessages.length - 1].content;

      const route = resolveGatewayModelRoute({
        model: requestedModel,
        prompt: lastUserPrompt,
        accounts,
        preSwitchPct,
      });

      if (!route.targetAccount) {
        sendJson(res, 503, {
          error: {
            message:
              'No provider account is configured on this gateway yet. Connect a provider API key (e.g. GEMINI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY) and restart.',
            type: 'service_unavailable',
          },
        });
        return;
      }

      const candidates = [route.targetAccount, ...route.backupAccounts].filter(
        (acc, idx, arr) => arr.findIndex((x) => x.id === acc.id) === idx
      );

      let succeeded: GatewayInvokeOutput | null = null;
      let chosenAccount: ConnectedAccount | null = null;
      let switchedFrom: string | null = null;
      let switchCount = 0;
      let lastError = 'All connected accounts failed.';
      let lastStatus = 502;

      for (let i = 0; i < candidates.length; i++) {
        const candidate = candidates[i];
        const result = await invoker({
          account: candidate,
          messages: safeMessages,
          temperature,
          maxTokens,
        });

        if (result.ok) {
          succeeded = result;
          chosenAccount = candidate;
          if (i > 0) {
            switchedFrom = candidates[0].name;
            switchCount = i;
          }
          break;
        }

        lastError = result.error || lastError;
        lastStatus = result.status || lastStatus;

        // Immediately record cooldown on HTTP 429 so subsequent calls route around it
        if (result.status === 429) {
          const idx = accounts.findIndex((a) => a.id === candidate.id);
          if (idx >= 0) {
            accounts[idx] = {
              ...accounts[idx],
              cooldownUntil: Date.now() + 60_000,
              status: 'cooling',
              lastError: 'HTTP 429 rate limit',
            };
          }
        }
      }

      if (!succeeded || !chosenAccount) {
        sendJson(res, lastStatus === 429 ? 429 : 502, {
          error: { message: lastError, type: 'upstream_error' },
        });
        return;
      }

      // Record real measured usage on both the key record and the serving account
      const keyIdx = keys.findIndex((k) => k.id === auth.keyRecord!.id);
      if (keyIdx >= 0) {
        keys[keyIdx] = recordGatewayKeyUsage(keys[keyIdx], succeeded.totalTokens, switchCount);
      }

      const accIdx = accounts.findIndex((a) => a.id === chosenAccount!.id);
      if (accIdx >= 0) {
        accounts[accIdx] = {
          ...accounts[accIdx],
          lastLatencyMs: succeeded.latencyMs,
          status: 'ready',
          lastError: null,
          usageEvents: [
            ...accounts[accIdx].usageEvents,
            {
              timestamp: Date.now(),
              inputTokens: succeeded.inputTokens,
              outputTokens: succeeded.outputTokens,
              totalTokens: succeeded.totalTokens,
              requests: 1,
              latencyMs: succeeded.latencyMs,
              status: 200,
            },
          ],
        };
      }

      const completionId = `chatcmpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const created = Math.floor(Date.now() / 1000);

      if (wantStream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Content-Type-Options': 'nosniff',
        });

        const chunks = chunkTextForSse(succeeded.outputText);
        // Role intro chunk
        res.write(
          `data: ${JSON.stringify({
            id: completionId,
            object: 'chat.completion.chunk',
            created,
            model: requestedModel,
            choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }],
          })}\n\n`
        );
        for (const piece of chunks) {
          res.write(
            `data: ${JSON.stringify({
              id: completionId,
              object: 'chat.completion.chunk',
              created,
              model: requestedModel,
              choices: [{ index: 0, delta: { content: piece }, finish_reason: null }],
            })}\n\n`
          );
        }
        res.write(
          `data: ${JSON.stringify({
            id: completionId,
            object: 'chat.completion.chunk',
            created,
            model: requestedModel,
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            usage: {
              prompt_tokens: succeeded.inputTokens,
              completion_tokens: succeeded.outputTokens,
              total_tokens: succeeded.totalTokens,
            },
            quantapool: {
              route: route.routeReason,
              profile: route.layerPlan.profile,
              servedBy: chosenAccount.name,
              modelUsed: succeeded.model,
              switchedFrom,
              privacyRedactedCount,
            },
          })}\n\n`
        );
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      sendJson(res, 200, {
        id: completionId,
        object: 'chat.completion',
        created,
        model: requestedModel,
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: succeeded.outputText,
            },
            finish_reason: 'stop',
          },
        ],
        usage: {
          prompt_tokens: succeeded.inputTokens,
          completion_tokens: succeeded.outputTokens,
          total_tokens: succeeded.totalTokens,
        },
        quantapool: {
          route: route.routeReason,
          profile: route.layerPlan.profile,
          servedBy: chosenAccount.name,
          modelUsed: succeeded.model,
          switchedFrom,
          privacyRedactedCount,
          latencyMs: succeeded.latencyMs,
        },
      });
      return;
    }

    sendJson(res, 404, {
      error: { message: `Unknown gateway endpoint: ${method} ${pathname}`, type: 'not_found' },
    });
  });

  return {
    server,
    host,
    port,
    mode,
    accounts,
    keys,
  };
}

async function startStandaloneGateway() {
  const { accounts, providerSecrets } = loadEnvGatewayAccounts();
  const keys = await loadEnvGatewayKeys();
  const host = process.env.GATEWAY_HOST?.trim() || DEFAULT_HOST;
  const port = Number(process.env.GATEWAY_PORT) || DEFAULT_PORT;

  const instance = createGatewayServer({
    host,
    port,
    accounts,
    keys,
    providerSecrets,
  });

  instance.server.listen(port, host, () => {
    console.log(`[QuantaPool Gateway] Listening on http://${host}:${port}/v1 (${instance.mode})`);
    console.log(
      `[QuantaPool Gateway] Accounts ready: ${accounts.length} | Active keys: ${keys.filter((k) => k.status === 'active').length}`
    );
    if (keys.length === 0) {
      console.log(
        '[QuantaPool Gateway] Tip: Set GATEWAY_KEY_HASHES=<sha256> or GATEWAY_KEYS_FILE=<path> to authorize sk-swarm-... keys.'
      );
    }
    if (accounts.length === 0) {
      console.log(
        '[QuantaPool Gateway] Tip: Set GEMINI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY.'
      );
    }
  });
}

const isDirectMain =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectMain) {
  void startStandaloneGateway();
}
