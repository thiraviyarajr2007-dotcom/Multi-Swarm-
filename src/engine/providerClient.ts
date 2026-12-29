import { readVaultSecret } from './cryptoVault';
import {
  ConnectedAccount,
  ProviderGroupId,
  RateLimitSnapshot,
  parseRateLimitHeaders,
  selectNextHealthyAccount,
} from './quotaMath';

export interface ProviderInvokeResult {
  ok: boolean;
  accountId: string;
  accountName: string;
  model: string;
  outputText: string;
  latencyMs: number;
  status: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  rateLimitSnapshot: RateLimitSnapshot | null;
  error?: string;
}

export interface FailoverAttempt {
  accountId: string;
  accountName: string;
  status: number;
  reason: string;
}

export interface FailoverInvokeResult {
  result: ProviderInvokeResult | null;
  attempts: FailoverAttempt[];
  switchedFrom?: string;
}

export interface ProviderCatalogMeta {
  group: ProviderGroupId;
  label: string;
  defaultEndpoint: string;
  defaultModel: string;
  needsApiKey: boolean;
  isLocal?: boolean;
  placeholder: string;
}

export const REAL_PROVIDER_CATALOG: ProviderCatalogMeta[] = [
  {
    group: 'google',
    label: 'Google Gemini',
    defaultEndpoint: '/api/gemini/generate',
    defaultModel: 'gemini-helium',
    needsApiKey: true,
    placeholder: 'name@gmail.com',
  },
  {
    group: 'groq',
    label: 'Groq',
    defaultEndpoint: 'https://api.groq.com/openai/v1/chat/completions',
    defaultModel: 'llama-3.3-70b-versatile',
    needsApiKey: true,
    placeholder: 'https://api.groq.com/openai/v1/chat/completions',
  },
  {
    group: 'openrouter',
    label: 'OpenRouter',
    defaultEndpoint: 'https://openrouter.ai/api/v1/chat/completions',
    defaultModel: 'qwen/qwen-2.5-coder-32b-instruct',
    needsApiKey: true,
    placeholder: 'https://openrouter.ai/api/v1/chat/completions',
  },
  {
    group: 'openai',
    label: 'OpenAI / ChatGPT',
    defaultEndpoint: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4.1-mini',
    needsApiKey: true,
    placeholder: 'https://api.openai.com/v1/chat/completions',
  },
  {
    group: 'anthropic',
    label: 'Anthropic / Claude',
    defaultEndpoint: 'https://api.anthropic.com/v1/messages',
    defaultModel: 'claude-3-7-sonnet-latest',
    needsApiKey: true,
    placeholder: 'https://api.anthropic.com/v1/messages',
  },
  {
    group: 'deepseek',
    label: 'DeepSeek',
    defaultEndpoint: 'https://api.deepseek.com/v1/chat/completions',
    defaultModel: 'deepseek-chat',
    needsApiKey: true,
    placeholder: 'https://api.deepseek.com/v1/chat/completions',
  },
  {
    group: 'mistral',
    label: 'Mistral',
    defaultEndpoint: 'https://api.mistral.ai/v1/chat/completions',
    defaultModel: 'codestral-latest',
    needsApiKey: true,
    placeholder: 'https://api.mistral.ai/v1/chat/completions',
  },
  {
    group: 'fireworks',
    label: 'Fireworks AI',
    defaultEndpoint: 'https://api.fireworks.ai/inference/v1/chat/completions',
    defaultModel: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
    needsApiKey: true,
    placeholder: 'https://api.fireworks.ai/inference/v1/chat/completions',
  },
  {
    group: 'together',
    label: 'Together AI',
    defaultEndpoint: 'https://api.together.xyz/v1/chat/completions',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    needsApiKey: true,
    placeholder: 'https://api.together.xyz/v1/chat/completions',
  },
  {
    group: 'ollama',
    label: 'Ollama (Local Device)',
    defaultEndpoint: 'http://localhost:11434/api/chat',
    defaultModel: 'qwen2.5-coder:7b',
    needsApiKey: false,
    isLocal: true,
    placeholder: 'http://localhost:11434/api/chat',
  },
  {
    group: 'custom',
    label: 'Custom HTTPS Bridge',
    defaultEndpoint: '',
    defaultModel: 'custom-model',
    needsApiKey: true,
    placeholder: 'https://your-gateway.example.com/v1/chat/completions',
  },
];

function extractOpenAiUsage(data: unknown): { inputTokens: number; outputTokens: number; totalTokens: number } {
  const u = (data as { usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } })?.usage;
  const inputTokens = Number(u?.prompt_tokens ?? 0);
  const outputTokens = Number(u?.completion_tokens ?? 0);
  const totalTokens = Number(u?.total_tokens ?? inputTokens + outputTokens);
  return {
    inputTokens: Number.isFinite(inputTokens) ? inputTokens : 0,
    outputTokens: Number.isFinite(outputTokens) ? outputTokens : 0,
    totalTokens: Number.isFinite(totalTokens) ? totalTokens : 0,
  };
}

/**
 * Executes a real network request against the account's actual provider endpoint.
 * Zero simulated outputs — propagates real HTTP codes (including 429) and measured latency.
 */
export async function invokeRealAccount(params: {
  account: ConnectedAccount;
  prompt: string;
  systemInstruction?: string;
  jsonSchema?: Record<string, unknown>;
  signal?: AbortSignal;
}): Promise<ProviderInvokeResult> {
  const { account, prompt, systemInstruction, jsonSchema, signal } = params;
  const t0 = performance.now();

  // 1. Server-side built-in Google Gemini route (uses server process.env.GEMINI_API_KEY)
  if (account.isBuiltInServer) {
    try {
      const res = await fetch('/api/gemini/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          systemInstruction,
          model: account.model || 'gemini-helium',
          jsonSchema,
        }),
        signal,
      });
      const json = (await res.json()) as {
        ok?: boolean;
        outputText?: string;
        latencyMs?: number;
        usage?: { inputTokens: number; outputTokens: number; totalTokens: number } | null;
        error?: string;
      };
      const latencyMs = json.latencyMs ?? Math.round(performance.now() - t0);
      return {
        ok: res.ok && Boolean(json.ok),
        accountId: account.id,
        accountName: account.name,
        model: account.model || 'gemini-helium',
        outputText: json.outputText ?? '',
        latencyMs,
        status: res.status,
        inputTokens: json.usage?.inputTokens ?? 0,
        outputTokens: json.usage?.outputTokens ?? 0,
        totalTokens: json.usage?.totalTokens ?? 0,
        rateLimitSnapshot: null,
        error: res.ok ? undefined : json.error || `Request failed (HTTP ${res.status}).`,
      };
    } catch (err) {
      return {
        ok: false,
        accountId: account.id,
        accountName: account.name,
        model: account.model,
        outputText: '',
        latencyMs: Math.round(performance.now() - t0),
        status: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        rateLimitSnapshot: null,
        error: err instanceof Error ? err.message : 'Network error calling Gemini server route.',
      };
    }
  }

  // 2. Local Ollama direct browser fetch (never leaves user's machine)
  if (account.group === 'ollama') {
    try {
      const endpoint = account.endpoint || 'http://localhost:11434/api/chat';
      const parsed = new URL(endpoint);
      if (parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
        throw new Error('Ollama local endpoint must point to localhost or 127.0.0.1.');
      }
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: account.model || 'qwen2.5-coder:7b',
          stream: false,
          messages: [
            ...(systemInstruction ? [{ role: 'system', content: systemInstruction }] : []),
            { role: 'user', content: prompt },
          ],
        }),
        signal,
      });
      const json = (await res.json()) as {
        message?: { content?: string };
        prompt_eval_count?: number;
        eval_count?: number;
        error?: string;
      };
      const inputTokens = Number(json.prompt_eval_count ?? 0);
      const outputTokens = Number(json.eval_count ?? 0);
      return {
        ok: res.ok,
        accountId: account.id,
        accountName: account.name,
        model: account.model,
        outputText: json.message?.content ?? '',
        latencyMs: Math.round(performance.now() - t0),
        status: res.status,
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        rateLimitSnapshot: null,
        error: res.ok ? undefined : json.error || `Ollama returned HTTP ${res.status}.`,
      };
    } catch (err) {
      return {
        ok: false,
        accountId: account.id,
        accountName: account.name,
        model: account.model,
        outputText: '',
        latencyMs: Math.round(performance.now() - t0),
        status: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        rateLimitSnapshot: null,
        error: err instanceof Error ? err.message : 'Ollama local server is not reachable.',
      };
    }
  }

  // 3. User-connected HTTPS provider via SSRF-hardened server proxy
  const apiKey = account.secretRefId ? await readVaultSecret(account.secretRefId) : null;
  if (!apiKey) {
    return {
      ok: false,
      accountId: account.id,
      accountName: account.name,
      model: account.model,
      outputText: '',
      latencyMs: Math.round(performance.now() - t0),
      status: 401,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      rateLimitSnapshot: null,
      error: `Missing saved key for ${account.name}. Re-connect this account.`,
    };
  }

  const isAnthropic = account.group === 'anthropic';
  const isGoogleByok = account.group === 'google' && account.endpoint.includes('generativelanguage.googleapis.com');

  let headers: Record<string, string>;
  let body: unknown;

  if (isAnthropic) {
    headers = {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    };
    body = {
      model: account.model,
      max_tokens: 1024,
      system: systemInstruction,
      messages: [{ role: 'user', content: prompt }],
    };
  } else if (isGoogleByok) {
    headers = { 'Content-Type': 'application/json' };
    body = {
      contents: [{ parts: [{ text: systemInstruction ? `${systemInstruction}\n\n${prompt}` : prompt }] }],
    };
  } else {
    headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    };
    body = {
      model: account.model,
      messages: [
        ...(systemInstruction ? [{ role: 'system', content: systemInstruction }] : []),
        { role: 'user', content: prompt },
      ],
    };
  }

  try {
    const proxyRes = await fetch('/api/provider/proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: isGoogleByok
          ? `${account.endpoint.replace(/\/$/, '')}/models/${encodeURIComponent(account.model)}:generateContent?key=${encodeURIComponent(apiKey)}`
          : account.endpoint,
        method: 'POST',
        allowCustomHttps: account.group === 'custom',
        headers,
        body,
      }),
      signal,
    });

    const payload = (await proxyRes.json()) as {
      ok?: boolean;
      status?: number;
      latencyMs?: number;
      rateLimitHeaders?: Record<string, string>;
      data?: unknown;
      error?: string;
    };

    const status = payload.status ?? proxyRes.status;
    const rateLimitSnapshot = parseRateLimitHeaders(payload.rateLimitHeaders ?? {});
    const latencyMs = payload.latencyMs ?? Math.round(performance.now() - t0);

    if (!payload.ok) {
      const errObj = payload.data as { error?: { message?: string } | string } | undefined;
      const errMsg =
        typeof errObj?.error === 'string'
          ? errObj.error
          : errObj?.error?.message || payload.error || `Provider error (HTTP ${status}).`;
      return {
        ok: false,
        accountId: account.id,
        accountName: account.name,
        model: account.model,
        outputText: '',
        latencyMs,
        status,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        rateLimitSnapshot,
        error: errMsg,
      };
    }

    let outputText = '';
    let usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

    if (isAnthropic) {
      const d = payload.data as {
        content?: Array<{ text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      outputText = d?.content?.map((c) => c.text ?? '').join('') ?? '';
      usage = {
        inputTokens: Number(d?.usage?.input_tokens ?? 0),
        outputTokens: Number(d?.usage?.output_tokens ?? 0),
        totalTokens: Number(d?.usage?.input_tokens ?? 0) + Number(d?.usage?.output_tokens ?? 0),
      };
    } else if (isGoogleByok) {
      const d = payload.data as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
      };
      outputText = d?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
      usage = {
        inputTokens: Number(d?.usageMetadata?.promptTokenCount ?? 0),
        outputTokens: Number(d?.usageMetadata?.candidatesTokenCount ?? 0),
        totalTokens: Number(d?.usageMetadata?.totalTokenCount ?? 0),
      };
    } else {
      const d = payload.data as { choices?: Array<{ message?: { content?: string } }> };
      outputText = d?.choices?.[0]?.message?.content ?? '';
      usage = extractOpenAiUsage(payload.data);
    }

    return {
      ok: true,
      accountId: account.id,
      accountName: account.name,
      model: account.model,
      outputText,
      latencyMs,
      status,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      totalTokens: usage.totalTokens,
      rateLimitSnapshot,
    };
  } catch (err) {
    return {
      ok: false,
      accountId: account.id,
      accountName: account.name,
      model: account.model,
      outputText: '',
      latencyMs: Math.round(performance.now() - t0),
      status: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      rateLimitSnapshot: null,
      error: err instanceof Error ? err.message : 'Network error contacting provider proxy.',
    };
  }
}

/**
 * Executes a request with automatic zero-drop context failover across healthy accounts.
 * Accepts an injectable `invoker` for deterministic automated failover testing.
 */
export async function invokeWithAutoFailover(params: {
  accounts: ConnectedAccount[];
  prompt: string;
  systemInstruction?: string;
  jsonSchema?: Record<string, unknown>;
  preferredGroup?: ProviderGroupId;
  excludeIds?: Set<string>;
  autoSwitchThresholdPct: number;
  nowMs?: number;
  invoker?: typeof invokeRealAccount;
  signal?: AbortSignal;
}): Promise<FailoverInvokeResult> {
  const invoke = params.invoker ?? invokeRealAccount;
  const tried = new Set<string>(params.excludeIds ?? []);
  const attempts: FailoverAttempt[] = [];
  let firstFailedName: string | undefined;

  for (let hop = 0; hop < Math.max(1, params.accounts.length); hop++) {
    const candidate = selectNextHealthyAccount(params.accounts, {
      excludeIds: tried,
      preferredGroup: hop === 0 ? params.preferredGroup : undefined,
      nowMs: params.nowMs ?? Date.now(),
      autoSwitchThresholdPct: params.autoSwitchThresholdPct,
    });
    if (!candidate) break;

    tried.add(candidate.id);
    const res = await invoke({
      account: candidate,
      prompt: params.prompt,
      systemInstruction: params.systemInstruction,
      jsonSchema: params.jsonSchema,
      signal: params.signal,
    });

    if (res.ok) {
      return {
        result: res,
        attempts,
        switchedFrom: firstFailedName,
      };
    }

    if (!firstFailedName) firstFailedName = candidate.name;
    attempts.push({
      accountId: candidate.id,
      accountName: candidate.name,
      status: res.status,
      reason: res.error || `HTTP ${res.status}`,
    });

    // Only retry automatically on rate limit (429), timeout/server error (5xx), or network failure
    if (res.status !== 429 && res.status !== 0 && res.status < 500) {
      return { result: res, attempts, switchedFrom: undefined };
    }
  }

  return { result: null, attempts, switchedFrom: firstFailedName };
}
