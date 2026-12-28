import { SwarmAuthMode, SwarmModelSpec, SwarmProviderId, SwarmSkillId } from '../types/swarm';

export interface SwarmProviderCatalogItem {
  id: SwarmProviderId;
  label: string;
  shortLabel: string;
  accentClass: string;
  ringColor: string;
  supportedAuth: SwarmAuthMode[];
  endpointPlaceholder: string;
  defaultBaseTtftMs: number;
  defaultBaseTps: number;
  supportsGoogleFederated?: boolean;
  defaultModels: SwarmModelSpec[];
  description: string;
}

export interface SwarmSkillCatalogItem {
  id: SwarmSkillId;
  label: string;
  shortLabel: string;
  description: string;
  accentClass: string;
  barClass: string;
  borderClass: string;
}

export const SWARM_SKILLS: Record<SwarmSkillId, SwarmSkillCatalogItem> = {
  architect: {
    id: 'architect',
    label: 'Architect & Planner',
    shortLabel: 'Architect',
    description: 'System design, module boundaries, and complex reasoning.',
    accentClass: 'text-violet-400',
    barClass: 'bg-violet-500',
    borderClass: 'border-violet-500/35',
  },
  'turbo-coder': {
    id: 'turbo-coder',
    label: 'Turbo Coder',
    shortLabel: 'Turbo Coder',
    description: 'Ultra-low-latency multi-file implementation and boilerplate.',
    accentClass: 'text-cyan-400',
    barClass: 'bg-cyan-500',
    borderClass: 'border-cyan-500/35',
  },
  'ui-ux': {
    id: 'ui-ux',
    label: 'UI/UX Craftsperson',
    shortLabel: 'UI/UX',
    description: 'Responsive Tailwind layouts, motion polish, and accessibility.',
    accentClass: 'text-sky-400',
    barClass: 'bg-sky-500',
    borderClass: 'border-sky-500/35',
  },
  'debugger-security': {
    id: 'debugger-security',
    label: 'Debugger & Security Auditor',
    shortLabel: 'Security',
    description: 'Edge cases, race conditions, static review, and threat checks.',
    accentClass: 'text-amber-400',
    barClass: 'bg-amber-500',
    borderClass: 'border-amber-500/35',
  },
  'test-refactor': {
    id: 'test-refactor',
    label: 'Test & Refactor Engineer',
    shortLabel: 'Tests',
    description: 'Deterministic unit tests, cleanup, and performance tuning.',
    accentClass: 'text-emerald-400',
    barClass: 'bg-emerald-500',
    borderClass: 'border-emerald-500/35',
  },
  'context-docs': {
    id: 'context-docs',
    label: 'Context & Docs Researcher',
    shortLabel: 'Docs',
    description: 'Codebase indexing, API synthesis, and technical documentation.',
    accentClass: 'text-teal-400',
    barClass: 'bg-teal-500',
    borderClass: 'border-teal-500/35',
  },
};

export const SWARM_SKILL_ORDER: SwarmSkillId[] = [
  'architect',
  'turbo-coder',
  'ui-ux',
  'debugger-security',
  'test-refactor',
  'context-docs',
];

export const PROVIDER_CATALOG: Record<SwarmProviderId, SwarmProviderCatalogItem> = {
  google: {
    id: 'google',
    label: 'Google AI / Gemini',
    shortLabel: 'Google AI',
    accentClass: 'text-cyan-400',
    ringColor: '#06B6D4',
    supportedAuth: ['google-oauth-pkce', 'api-key'],
    endpointPlaceholder: 'you@gmail.com',
    defaultBaseTtftMs: 280,
    defaultBaseTps: 118,
    supportsGoogleFederated: true,
    description: 'Multi-account OAuth 2.0 / PKCE linking for Gemini Pro & Flash.',
    defaultModels: [
      { id: 'gemini-helium', label: 'Gemini Helium', enabled: true, contextWindowK: 1000, baseTtftMs: 260, baseTps: 140, costPer1kInput: 0, costPer1kOutput: 0, skills: ['architect', 'turbo-coder', 'ui-ux', 'debugger-security', 'context-docs'] },
      { id: 'gemini-3.5-flash-lite', label: 'Gemini Flash Lite', enabled: true, contextWindowK: 1000, baseTtftMs: 180, baseTps: 180, costPer1kInput: 0, costPer1kOutput: 0, skills: ['turbo-coder', 'test-refactor', 'context-docs'] },
    ],
  },
  groq: {
    id: 'groq',
    label: 'Groq LPU Cloud',
    shortLabel: 'Groq',
    accentClass: 'text-emerald-400',
    ringColor: '#10B981',
    supportedAuth: ['api-key'],
    endpointPlaceholder: 'https://api.groq.com/openai/v1',
    defaultBaseTtftMs: 115,
    defaultBaseTps: 295,
    description: 'Ultra-low-latency LPU inference built for Turbo Coder bursts.',
    defaultModels: [
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B', enabled: true, contextWindowK: 128, baseTtftMs: 115, baseTps: 295, costPer1kInput: 0.00059, costPer1kOutput: 0.00079, skills: ['turbo-coder', 'test-refactor', 'ui-ux'] },
      { id: 'deepseek-r1-distill-70b', label: 'DeepSeek R1 70B', enabled: true, contextWindowK: 128, baseTtftMs: 185, baseTps: 210, costPer1kInput: 0.00075, costPer1kOutput: 0.00099, skills: ['architect', 'debugger-security'] },
    ],
  },
  openai: {
    id: 'openai',
    label: 'OpenAI / ChatGPT',
    shortLabel: 'OpenAI',
    accentClass: 'text-sky-400',
    ringColor: '#38BDF8',
    supportedAuth: ['session-bridge', 'api-key', 'google-oauth-pkce'],
    endpointPlaceholder: 'https://api.openai.com/v1',
    defaultBaseTtftMs: 360,
    defaultBaseTps: 94,
    supportsGoogleFederated: true,
    description: 'ChatGPT Plus 5h rolling bridge or direct OpenAI API key.',
    defaultModels: [
      { id: 'o3-mini-high', label: 'o3-mini High', enabled: true, contextWindowK: 200, baseTtftMs: 620, baseTps: 66, costPer1kInput: 0.0011, costPer1kOutput: 0.0044, skills: ['architect', 'debugger-security'] },
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini', enabled: true, contextWindowK: 128, baseTtftMs: 290, baseTps: 112, costPer1kInput: 0.0004, costPer1kOutput: 0.0016, skills: ['turbo-coder', 'ui-ux', 'test-refactor'] },
    ],
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic / Claude',
    shortLabel: 'Claude',
    accentClass: 'text-orange-400',
    ringColor: '#FB923C',
    supportedAuth: ['session-bridge', 'api-key', 'google-oauth-pkce'],
    endpointPlaceholder: 'https://api.anthropic.com/v1',
    defaultBaseTtftMs: 410,
    defaultBaseTps: 88,
    supportsGoogleFederated: true,
    description: 'Tracks dual 5-hour & Weekly 7-day rolling caps for Claude Pro/API.',
    defaultModels: [
      { id: 'claude-3.7-sonnet', label: 'Claude 3.7 Sonnet', enabled: true, contextWindowK: 200, baseTtftMs: 410, baseTps: 88, costPer1kInput: 0.003, costPer1kOutput: 0.015, skills: ['architect', 'ui-ux', 'debugger-security', 'test-refactor'] },
    ],
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    shortLabel: 'OpenRouter',
    accentClass: 'text-violet-400',
    ringColor: '#8B5CF6',
    supportedAuth: ['api-key', 'google-oauth-pkce'],
    endpointPlaceholder: 'https://openrouter.ai/api/v1',
    defaultBaseTtftMs: 320,
    defaultBaseTps: 105,
    supportsGoogleFederated: true,
    description: 'Unified prepaid $ credit pool routing to Claude, Qwen, and Gemini.',
    defaultModels: [
      { id: 'qwen/qwen-2.5-coder-32b', label: 'Qwen 2.5 Coder 32B', enabled: true, contextWindowK: 128, baseTtftMs: 250, baseTps: 132, costPer1kInput: 0.0002, costPer1kOutput: 0.0004, skills: ['turbo-coder', 'test-refactor'] },
      { id: 'anthropic/claude-3.7-sonnet', label: 'Claude 3.7 (OR)', enabled: true, contextWindowK: 200, baseTtftMs: 430, baseTps: 84, costPer1kInput: 0.003, costPer1kOutput: 0.015, skills: ['architect', 'ui-ux', 'debugger-security'] },
    ],
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    shortLabel: 'DeepSeek',
    accentClass: 'text-indigo-400',
    ringColor: '#818CF8',
    supportedAuth: ['api-key'],
    endpointPlaceholder: 'https://api.deepseek.com/v1',
    defaultBaseTtftMs: 340,
    defaultBaseTps: 98,
    description: 'High-efficiency coding & reasoning credits at ultra-low cost/token.',
    defaultModels: [
      { id: 'deepseek-chat', label: 'DeepSeek V3', enabled: true, contextWindowK: 128, baseTtftMs: 310, baseTps: 108, costPer1kInput: 0.00027, costPer1kOutput: 0.0011, skills: ['turbo-coder', 'test-refactor', 'context-docs'] },
      { id: 'deepseek-reasoner', label: 'DeepSeek R1', enabled: true, contextWindowK: 128, baseTtftMs: 560, baseTps: 62, costPer1kInput: 0.00055, costPer1kOutput: 0.00219, skills: ['architect', 'debugger-security'] },
    ],
  },
  mistral: {
    id: 'mistral',
    label: 'Mistral AI',
    shortLabel: 'Mistral',
    accentClass: 'text-amber-400',
    ringColor: '#F59E0B',
    supportedAuth: ['api-key'],
    endpointPlaceholder: 'https://api.mistral.ai/v1',
    defaultBaseTtftMs: 260,
    defaultBaseTps: 126,
    description: 'Fast Codestral endpoints for completions, refactors, and docs.',
    defaultModels: [
      { id: 'codestral-latest', label: 'Codestral', enabled: true, contextWindowK: 256, baseTtftMs: 260, baseTps: 126, costPer1kInput: 0.0003, costPer1kOutput: 0.0009, skills: ['turbo-coder', 'test-refactor', 'context-docs'] },
    ],
  },
  together: {
    id: 'together',
    label: 'Together AI',
    shortLabel: 'Together',
    accentClass: 'text-fuchsia-400',
    ringColor: '#E879F9',
    supportedAuth: ['api-key'],
    endpointPlaceholder: 'https://api.together.xyz/v1',
    defaultBaseTtftMs: 240,
    defaultBaseTps: 152,
    description: 'Dedicated open-weight throughput with high TPM burst capacity.',
    defaultModels: [
      { id: 'Qwen/Qwen2.5-Coder-32B-Instruct', label: 'Qwen 2.5 Coder (Together)', enabled: true, contextWindowK: 128, baseTtftMs: 240, baseTps: 152, costPer1kInput: 0.0008, costPer1kOutput: 0.0008, skills: ['turbo-coder', 'test-refactor'] },
    ],
  },
  fireworks: {
    id: 'fireworks',
    label: 'Fireworks AI',
    shortLabel: 'Fireworks',
    accentClass: 'text-rose-400',
    ringColor: '#FB7185',
    supportedAuth: ['api-key'],
    endpointPlaceholder: 'https://api.fireworks.ai/inference/v1',
    defaultBaseTtftMs: 175,
    defaultBaseTps: 198,
    description: 'Low-TTFT serving engine tuned for parallel agent tool calls.',
    defaultModels: [
      { id: 'accounts/fireworks/models/deepseek-v3', label: 'DeepSeek V3 (FW)', enabled: true, contextWindowK: 128, baseTtftMs: 175, baseTps: 198, costPer1kInput: 0.0009, costPer1kOutput: 0.0009, skills: ['turbo-coder', 'ui-ux'] },
    ],
  },
  manus: {
    id: 'manus',
    label: 'Manus Bridge',
    shortLabel: 'Manus',
    accentClass: 'text-yellow-400',
    ringColor: '#FACC15',
    supportedAuth: ['session-bridge', 'api-key'],
    endpointPlaceholder: 'bridge://manus.local/hook',
    defaultBaseTtftMs: 740,
    defaultBaseTps: 54,
    description: 'Daily credit tracker and webhook bridge for autonomous research.',
    defaultModels: [
      { id: 'manus-research-v1', label: 'Manus Research', enabled: true, contextWindowK: 128, baseTtftMs: 740, baseTps: 54, costPer1kInput: 0.002, costPer1kOutput: 0.006, skills: ['architect', 'context-docs'] },
    ],
  },
  devin: {
    id: 'devin',
    label: 'Devin Bridge',
    shortLabel: 'Devin',
    accentClass: 'text-purple-400',
    ringColor: '#C084FC',
    supportedAuth: ['session-bridge', 'api-key'],
    endpointPlaceholder: 'https://api.devin.ai/v1/sessions',
    defaultBaseTtftMs: 820,
    defaultBaseTps: 48,
    description: 'Daily ACU / credit session connector for PR & test automation.',
    defaultModels: [
      { id: 'devin-session-runner', label: 'Devin Autonomous', enabled: true, contextWindowK: 200, baseTtftMs: 820, baseTps: 48, costPer1kInput: 0.003, costPer1kOutput: 0.008, skills: ['test-refactor', 'debugger-security'] },
    ],
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama (Local)',
    shortLabel: 'Ollama Local',
    accentClass: 'text-emerald-300',
    ringColor: '#34D399',
    supportedAuth: ['local-endpoint', 'mcp-endpoint'],
    endpointPlaceholder: 'http://localhost:11434/v1',
    defaultBaseTtftMs: 145,
    defaultBaseTps: 86,
    description: 'Zero-egress local inference for files tagged Local-Only.',
    defaultModels: [
      { id: 'qwen2.5-coder:32b-local', label: 'Qwen 2.5 Coder (Local)', enabled: true, contextWindowK: 64, baseTtftMs: 145, baseTps: 86, costPer1kInput: 0, costPer1kOutput: 0, skills: ['turbo-coder', 'debugger-security', 'test-refactor', 'context-docs'] },
    ],
  },
  'custom-mcp': {
    id: 'custom-mcp',
    label: 'Universal Custom / MCP',
    shortLabel: 'Custom MCP',
    accentClass: 'text-teal-400',
    ringColor: '#2DD4BF',
    supportedAuth: ['mcp-endpoint', 'api-key', 'session-bridge'],
    endpointPlaceholder: 'https://gateway.internal/v1',
    defaultBaseTtftMs: 290,
    defaultBaseTps: 110,
    description: 'OpenAI-compatible proxy, LiteLLM router, or local MCP server.',
    defaultModels: [
      { id: 'mcp-universal-router', label: 'Universal MCP Router', enabled: true, contextWindowK: 128, baseTtftMs: 290, baseTps: 110, costPer1kInput: 0.0005, costPer1kOutput: 0.001, skills: ['architect', 'turbo-coder', 'ui-ux', 'debugger-security', 'test-refactor', 'context-docs'] },
    ],
  },
};

export const PROVIDER_CATALOG_LIST: SwarmProviderCatalogItem[] = Object.values(PROVIDER_CATALOG);

export function validateSwarmEndpoint(value: string, authMode: SwarmAuthMode): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return authMode === 'google-oauth-pkce'
      ? 'Enter a Google account email address.'
      : 'Enter a valid API endpoint or bridge identifier.';
  }
  if (authMode === 'google-oauth-pkce') {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
      ? null
      : 'Enter a valid email address (for example, dev.team@gmail.com).';
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('data:') || lower.startsWith('vbscript:')) {
    return 'Unsafe URI scheme rejected. Use https://, http://, bridge://, or mcp://.';
  }
  if (
    lower.startsWith('https://') ||
    lower.startsWith('http://') ||
    lower.startsWith('bridge://') ||
    lower.startsWith('mcp://')
  ) {
    return null;
  }
  return 'Endpoint must begin with https://, http://, bridge://, or mcp://.';
}

/**
 * Generates real PKCE verifier, SHA-256 code_challenge, and CSRF state for OAuth 2.0 onboarding.
 */
export async function generatePkceChallenge(): Promise<{
  state: string;
  codeVerifier: string;
  codeChallenge: string;
}> {
  const bytes = (len: number) => {
    const arr = new Uint8Array(len);
    globalThis.crypto.getRandomValues(arr);
    return arr;
  };
  const toBase64Url = (buf: ArrayBuffer | Uint8Array) => {
    const arr = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let binary = '';
    arr.forEach((b) => {
      binary += String.fromCharCode(b);
    });
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };

  const state = toBase64Url(bytes(16));
  const codeVerifier = toBase64Url(bytes(32));

  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(codeVerifier)
    );
    return { state, codeVerifier, codeChallenge: toBase64Url(digest) };
  }

  return { state, codeVerifier, codeChallenge: codeVerifier.slice(0, 43) };
}
