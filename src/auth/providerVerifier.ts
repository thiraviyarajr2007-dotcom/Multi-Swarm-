import {
  ProviderGroupId,
  RateLimitSnapshot,
  parseRateLimitHeaders,
} from '../engine/quotaMath';

export interface ProviderConsoleMeta {
  group: ProviderGroupId;
  label: string;
  mode: 'oauth' | 'guided-key' | 'local-bridge';
  consoleUrl?: string;
  consoleLabel?: string;
  verifyUrl?: string;
  creditsUrl?: string;
  description: string;
  isLocal?: boolean;
  browserNote?: string;
}

export const PROVIDER_CONSOLE_CATALOG: ProviderConsoleMeta[] = [
  {
    group: 'google',
    label: 'Google Gemini',
    mode: 'oauth',
    consoleUrl: 'https://aistudio.google.com/app/apikey',
    consoleLabel: 'Open Google AI Keys',
    verifyUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
    description: 'Link multiple Gmail accounts via Google Account Chooser or API key.',
  },
  {
    group: 'openrouter',
    label: 'OpenRouter',
    mode: 'oauth',
    consoleUrl: 'https://openrouter.ai/keys',
    consoleLabel: 'Open OpenRouter Keys',
    verifyUrl: 'https://openrouter.ai/api/v1/auth/key',
    creditsUrl: 'https://openrouter.ai/api/v1/auth/key',
    description: 'Official 1-click sign-in or key with live dollar credits tracking.',
  },
  {
    group: 'groq',
    label: 'Groq',
    mode: 'guided-key',
    consoleUrl: 'https://console.groq.com/keys',
    consoleLabel: 'Open Groq Console',
    verifyUrl: 'https://api.groq.com/openai/v1/models',
    description: 'Ultra-fast free & rolling-limit builders ranked live by speed.',
  },
  {
    group: 'openai',
    label: 'OpenAI / ChatGPT',
    mode: 'guided-key',
    consoleUrl: 'https://platform.openai.com/api-keys',
    consoleLabel: 'Open OpenAI Keys',
    verifyUrl: 'https://api.openai.com/v1/models',
    description: 'Connect API accounts or use Local Bridge for web ChatGPT Plus.',
  },
  {
    group: 'anthropic',
    label: 'Anthropic / Claude',
    mode: 'guided-key',
    consoleUrl: 'https://console.anthropic.com/settings/keys',
    consoleLabel: 'Open Anthropic Console',
    verifyUrl: 'https://api.anthropic.com/v1/models',
    description: 'Ideal Chief Architect or Independent 2nd-AI Auditor.',
  },
  {
    group: 'deepseek',
    label: 'DeepSeek',
    mode: 'guided-key',
    consoleUrl: 'https://platform.deepseek.com/api_keys',
    consoleLabel: 'Open DeepSeek Keys',
    verifyUrl: 'https://api.deepseek.com/models',
    description: 'Strong reasoning & cross-provider code verification.',
  },
  {
    group: 'mistral',
    label: 'Mistral',
    mode: 'guided-key',
    consoleUrl: 'https://console.mistral.ai/api-keys',
    consoleLabel: 'Open Mistral Console',
    verifyUrl: 'https://api.mistral.ai/v1/models',
    description: 'Fast Codestral & European-hosted coding endpoints.',
  },
  {
    group: 'fireworks',
    label: 'Fireworks AI',
    mode: 'guided-key',
    consoleUrl: 'https://fireworks.ai/account/api-keys',
    consoleLabel: 'Open Fireworks Keys',
    verifyUrl: 'https://api.fireworks.ai/inference/v1/models',
    description: 'High-throughput parallel builder models.',
  },
  {
    group: 'together',
    label: 'Together AI',
    mode: 'guided-key',
    consoleUrl: 'https://api.together.ai/settings/api-keys',
    consoleLabel: 'Open Together Keys',
    verifyUrl: 'https://api.together.xyz/v1/models',
    description: 'Wide open-weight catalog with fast JSON execution.',
  },
  {
    group: 'ollama',
    label: 'Ollama / LM Studio',
    mode: 'local-bridge',
    isLocal: true,
    verifyUrl: 'http://localhost:11434/api/tags',
    description: 'Private on-device models (zero API fees, stays on your computer).',
    browserNote: 'Browsers can only ping localhost when your local server allows CORS.',
  },
  {
    group: 'custom',
    label: 'Local Bridge / Custom',
    mode: 'local-bridge',
    description: 'Connect ChatGPT Plus bridge, Manus, Devin, or custom OpenAI-compatible HTTPS endpoints.',
    browserNote: 'Web app logins cannot be read directly from browser cookies for your security.',
  },
];

export interface ProviderVerifyResult {
  ok: boolean;
  status: number;
  latencyMs: number;
  modelCount: number | null;
  rateLimitSnapshot: RateLimitSnapshot | null;
  creditsRemainingUsd: number | null;
  creditsLimitUsd: number | null;
  creditsUsageUsd: number | null;
  error?: string;
}

export function extractCreditsFromPayload(
  group: ProviderGroupId,
  data: unknown
): { remaining: number | null; limit: number | null; usage: number | null } {
  if (group !== 'openrouter' || !data || typeof data !== 'object') {
    return { remaining: null, limit: null, usage: null };
  }
  const inner = (data as { data?: Record<string, unknown> }).data ?? (data as Record<string, unknown>);
  const limit = typeof inner.limit === 'number' && Number.isFinite(inner.limit) ? inner.limit : null;
  const usage = typeof inner.usage === 'number' && Number.isFinite(inner.usage) ? inner.usage : null;
  const remainingRaw = inner.limit_remaining;
  const remaining =
    typeof remainingRaw === 'number' && Number.isFinite(remainingRaw)
      ? Math.max(0, remainingRaw)
      : limit !== null && usage !== null
        ? Math.max(0, limit - usage)
        : null;
  return { remaining, limit, usage };
}

export function countModelsFromPayload(data: unknown): number | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as { data?: unknown[]; models?: unknown[] };
  if (Array.isArray(d.data)) return d.data.length;
  if (Array.isArray(d.models)) return d.models.length;
  return null;
}

/**
 * Fires a real lightweight verification call against the provider's official endpoint.
 * Zero mock verification — surfaces actual HTTP codes, latency, rate-limit headers & live credits.
 */
export async function verifyProviderAccount(params: {
  group: ProviderGroupId;
  endpoint?: string;
  apiKey?: string;
  allowCustomHttps?: boolean;
}): Promise<ProviderVerifyResult> {
  const t0 = performance.now();

  // Direct localhost ping for Ollama / LM Studio
  if (params.group === 'ollama') {
    try {
      const base = params.endpoint?.trim() || 'http://localhost:11434/api/chat';
      const parsed = new URL(base);
      if (parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
        return {
          ok: false,
          status: 400,
          latencyMs: 0,
          modelCount: null,
          rateLimitSnapshot: null,
          creditsRemainingUsd: null,
          creditsLimitUsd: null,
          creditsUsageUsd: null,
          error: 'Local endpoints must use localhost or 127.0.0.1.',
        };
      }
      const pingUrl = base.includes('/v1/')
        ? `${parsed.origin}/v1/models`
        : `${parsed.origin}/api/tags`;
      const res = await fetch(pingUrl, { method: 'GET' });
      const latencyMs = Math.round(performance.now() - t0);
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          latencyMs,
          modelCount: null,
          rateLimitSnapshot: null,
          creditsRemainingUsd: null,
          creditsLimitUsd: null,
          creditsUsageUsd: null,
          error: `Local server responded with HTTP ${res.status}.`,
        };
      }
      const json = (await res.json()) as unknown;
      return {
        ok: true,
        status: res.status,
        latencyMs,
        modelCount: countModelsFromPayload(json),
        rateLimitSnapshot: null,
        creditsRemainingUsd: null,
        creditsLimitUsd: null,
        creditsUsageUsd: null,
      };
    } catch {
      return {
        ok: false,
        status: 0,
        latencyMs: Math.round(performance.now() - t0),
        modelCount: null,
        rateLimitSnapshot: null,
        creditsRemainingUsd: null,
        creditsLimitUsd: null,
        creditsUsageUsd: null,
        error: 'Local server not reachable yet. Start Ollama/LM Studio with browser access enabled.',
      };
    }
  }

  const meta = PROVIDER_CONSOLE_CATALOG.find((p) => p.group === params.group);
  let verifyUrl = meta?.verifyUrl;
  if (params.group === 'custom' && params.endpoint) {
    try {
      const parsed = new URL(params.endpoint);
      verifyUrl = `${parsed.origin}/v1/models`;
    } catch {
      verifyUrl = params.endpoint;
    }
  }

  if (!verifyUrl) {
    return {
      ok: false,
      status: 400,
      latencyMs: 0,
      modelCount: null,
      rateLimitSnapshot: null,
      creditsRemainingUsd: null,
      creditsLimitUsd: null,
      creditsUsageUsd: null,
      error: 'Enter a valid HTTPS verification URL.',
    };
  }

  const apiKey = params.apiKey?.trim() || '';
  if (!apiKey) {
    return {
      ok: false,
      status: 401,
      latencyMs: 0,
      modelCount: null,
      rateLimitSnapshot: null,
      creditsRemainingUsd: null,
      creditsLimitUsd: null,
      creditsUsageUsd: null,
      error: 'Paste an access key first so we can verify this account.',
    };
  }

  try {
    const res = await fetch('/api/provider/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        group: params.group,
        verifyUrl,
        apiKey,
        allowCustomHttps: Boolean(params.allowCustomHttps || params.group === 'custom'),
      }),
    });
    const payload = (await res.json()) as {
      ok?: boolean;
      status?: number;
      latencyMs?: number;
      rateLimitHeaders?: Record<string, string>;
      data?: unknown;
      error?: string;
    };

    const credits = extractCreditsFromPayload(params.group, payload.data);
    return {
      ok: res.ok && Boolean(payload.ok),
      status: payload.status ?? res.status,
      latencyMs: payload.latencyMs ?? Math.round(performance.now() - t0),
      modelCount: countModelsFromPayload(payload.data),
      rateLimitSnapshot: parseRateLimitHeaders(payload.rateLimitHeaders ?? {}),
      creditsRemainingUsd: credits.remaining,
      creditsLimitUsd: credits.limit,
      creditsUsageUsd: credits.usage,
      error: res.ok && payload.ok
        ? undefined
        : payload.error || `Verification failed (HTTP ${payload.status ?? res.status}).`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      latencyMs: Math.round(performance.now() - t0),
      modelCount: null,
      rateLimitSnapshot: null,
      creditsRemainingUsd: null,
      creditsLimitUsd: null,
      creditsUsageUsd: null,
      error: err instanceof Error ? err.message : 'Unable to reach verification service.',
    };
  }
}
