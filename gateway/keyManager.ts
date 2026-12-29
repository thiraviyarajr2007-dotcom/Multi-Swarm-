import { isModelAllowedByKey } from './modelRouter.ts';

/**
 * Unified API Key Manager (`sk-swarm-...`) — universal Web Crypto (Browser + Node 22).
 * Security guarantees:
 *  - Generates 256-bit cryptographically random keys (`sk-swarm-<base64url>`).
 *  - Returns the plaintext secret ONLY ONCE at creation/rotation.
 *  - Stores ONLY SHA-256 hex digest + short non-sensitive display prefix.
 *  - Verifies keys using constant-time byte comparison.
 *  - Enforces status (active/paused/revoked), expiry, scope, allowed models, and daily caps.
 */

export type GatewayKeyScope = 'read-only' | 'swarm-execute';
export type GatewayKeyStatus = 'active' | 'paused' | 'revoked';

export interface GatewayKeyRecord {
  id: string;
  label: string;
  prefix: string;
  /** Lowercase 64-char SHA-256 hex digest. Plaintext is NEVER stored. */
  keyHash: string;
  scope: GatewayKeyScope;
  status: GatewayKeyStatus;
  allowedModels: string[];
  expiresAt: number | null;
  dailyTokenBudget: number | null;
  dailyRequestBudget: number | null;
  createdAt: number;
  lastUsedAt: number | null;
  rotatedFromId: string | null;
  dailyWindowDate: string; // YYYY-MM-DD (UTC)
  requestsToday: number;
  tokensToday: number;
  totalRequests: number;
  totalTokens: number;
  accountSwitches: number;
}

export interface CreateGatewayKeyInput {
  label: string;
  scope: GatewayKeyScope;
  allowedModels: string[];
  expiresAt?: number | null;
  dailyTokenBudget?: number | null;
  dailyRequestBudget?: number | null;
  nowMs?: number;
}

export interface CreatedGatewayKeyResult {
  record: GatewayKeyRecord;
  /** Returned strictly ONCE. Callers must show it to the user and discard it from state. */
  plaintextKey: string;
}

export interface GatewayAuthResult {
  ok: boolean;
  status: 200 | 401 | 403 | 429;
  error?: string;
  keyRecord?: GatewayKeyRecord;
}

const KEY_PREFIX = 'sk-swarm-';

function getUtcDateStamp(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Generates a 256-bit CSPRNG unified API key (`sk-swarm-<43 base64url chars>`).
 */
export function generateSwarmApiKey(): string {
  const bytes = new Uint8Array(32); // 256 bits of entropy
  if (!globalThis.crypto || typeof globalThis.crypto.getRandomValues !== 'function') {
    throw new Error('Secure random generator unavailable in this runtime.');
  }
  globalThis.crypto.getRandomValues(bytes);
  return `${KEY_PREFIX}${bytesToBase64Url(bytes)}`;
}

/**
 * Computes lowercase SHA-256 hex digest using standard Web Crypto (Browser + Node 20+).
 */
export async function hashGatewayKey(plaintextKey: string): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Web Crypto SHA-256 is unavailable in this runtime.');
  }
  const encoded = new TextEncoder().encode(plaintextKey.trim());
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Constant-time hex string comparison to prevent timing side channels.
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Builds a short masked display prefix (e.g. "sk-swarm-ab12…") containing zero usable secret entropy.
 */
export function buildMaskedKeyPrefix(plaintextKey: string): string {
  const body = plaintextKey.startsWith(KEY_PREFIX)
    ? plaintextKey.slice(KEY_PREFIX.length)
    : plaintextKey;
  return `${KEY_PREFIX}${body.slice(0, 4)}…`;
}

export async function createGatewayKey(input: CreateGatewayKeyInput): Promise<CreatedGatewayKeyResult> {
  const nowMs = input.nowMs ?? Date.now();
  const label = input.label.trim();
  if (!label) {
    throw new Error('Give this API key a short label (for example, "Cursor Laptop").');
  }

  const allowedModels =
    input.allowedModels && input.allowedModels.length > 0
      ? Array.from(new Set(input.allowedModels.map((m) => m.trim()).filter(Boolean)))
      : ['swarm/*'];

  const plaintextKey = generateSwarmApiKey();
  const keyHash = await hashGatewayKey(plaintextKey);
  const id = `gwkey-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

  const record: GatewayKeyRecord = {
    id,
    label,
    prefix: buildMaskedKeyPrefix(plaintextKey),
    keyHash,
    scope: input.scope,
    status: 'active',
    allowedModels,
    expiresAt:
      typeof input.expiresAt === 'number' && Number.isFinite(input.expiresAt)
        ? input.expiresAt
        : null,
    dailyTokenBudget:
      typeof input.dailyTokenBudget === 'number' && input.dailyTokenBudget > 0
        ? Math.round(input.dailyTokenBudget)
        : null,
    dailyRequestBudget:
      typeof input.dailyRequestBudget === 'number' && input.dailyRequestBudget > 0
        ? Math.round(input.dailyRequestBudget)
        : null,
    createdAt: nowMs,
    lastUsedAt: null,
    rotatedFromId: null,
    dailyWindowDate: getUtcDateStamp(nowMs),
    requestsToday: 0,
    tokensToday: 0,
    totalRequests: 0,
    totalTokens: 0,
    accountSwitches: 0,
  };

  return { record, plaintextKey };
}

export async function rotateGatewayKey(
  existing: GatewayKeyRecord,
  nowMs: number = Date.now()
): Promise<{
  revokedRecord: GatewayKeyRecord;
  newRecord: GatewayKeyRecord;
  plaintextKey: string;
}> {
  const created = await createGatewayKey({
    label: existing.label,
    scope: existing.scope,
    allowedModels: existing.allowedModels,
    expiresAt: existing.expiresAt,
    dailyTokenBudget: existing.dailyTokenBudget,
    dailyRequestBudget: existing.dailyRequestBudget,
    nowMs,
  });

  return {
    revokedRecord: { ...existing, status: 'revoked' },
    newRecord: { ...created.record, rotatedFromId: existing.id },
    plaintextKey: created.plaintextKey,
  };
}

/**
 * Extracts raw Bearer token safely from an Authorization header value.
 */
export function extractBearerToken(authHeader: string | undefined | null): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const trimmed = authHeader.trim();
  const match = trimmed.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : null;
}

/**
 * Normalizes daily usage counters if UTC date rolled over.
 */
export function getEffectiveDailyCounters(
  record: GatewayKeyRecord,
  nowMs: number = Date.now()
): { date: string; requestsToday: number; tokensToday: number } {
  const today = getUtcDateStamp(nowMs);
  if (record.dailyWindowDate !== today) {
    return { date: today, requestsToday: 0, tokensToday: 0 };
  }
  return {
    date: today,
    requestsToday: record.requestsToday,
    tokensToday: record.tokensToday,
  };
}

/**
 * Authenticates and authorizes an incoming OpenAI-compatible gateway request.
 * Enforces SHA-256 constant-time hash match, status, expiry, scope, model allowlist, and daily budgets.
 */
export async function verifyGatewayRequestAuth(params: {
  authHeader: string | undefined | null;
  keys: GatewayKeyRecord[];
  requiredScope: GatewayKeyScope;
  requestedModel?: string;
  nowMs?: number;
}): Promise<GatewayAuthResult> {
  const nowMs = params.nowMs ?? Date.now();
  const token = extractBearerToken(params.authHeader);
  if (!token || !token.startsWith(KEY_PREFIX)) {
    return {
      ok: false,
      status: 401,
      error: 'Missing or invalid Bearer API key. Expected Authorization: Bearer sk-swarm-…',
    };
  }

  const candidateHash = await hashGatewayKey(token);
  let matched: GatewayKeyRecord | null = null;
  for (const key of params.keys) {
    if (timingSafeEqualHex(key.keyHash, candidateHash)) {
      matched = key;
      break;
    }
  }

  if (!matched) {
    return { ok: false, status: 401, error: 'Invalid API key.' };
  }
  if (matched.status === 'revoked') {
    return { ok: false, status: 401, error: 'This API key has been revoked.' };
  }
  if (matched.status === 'paused') {
    return { ok: false, status: 401, error: 'This API key is currently paused.' };
  }
  if (matched.expiresAt !== null && nowMs >= matched.expiresAt) {
    return { ok: false, status: 401, error: 'This API key has expired.' };
  }
  if (params.requiredScope === 'swarm-execute' && matched.scope === 'read-only') {
    return {
      ok: false,
      status: 403,
      error: 'This API key is read-only and cannot run completions.',
    };
  }
  if (params.requestedModel && !isModelAllowedByKey(params.requestedModel, matched.allowedModels)) {
    return {
      ok: false,
      status: 403,
      error: `Model "${params.requestedModel}" is not allowed for this API key.`,
    };
  }

  if (params.requiredScope === 'swarm-execute') {
    const daily = getEffectiveDailyCounters(matched, nowMs);
    if (matched.dailyRequestBudget !== null && daily.requestsToday >= matched.dailyRequestBudget) {
      return {
        ok: false,
        status: 429,
        error: `Daily request budget reached (${matched.dailyRequestBudget} requests/day).`,
      };
    }
    if (matched.dailyTokenBudget !== null && daily.tokensToday >= matched.dailyTokenBudget) {
      return {
        ok: false,
        status: 429,
        error: `Daily token budget reached (${matched.dailyTokenBudget} tokens/day).`,
      };
    }
  }

  return { ok: true, status: 200, keyRecord: matched };
}

/**
 * Increments a key's real usage counters after a completed request.
 */
export function recordGatewayKeyUsage(
  record: GatewayKeyRecord,
  tokensUsed: number,
  switches: number = 0,
  nowMs: number = Date.now()
): GatewayKeyRecord {
  const daily = getEffectiveDailyCounters(record, nowMs);
  const safeTokens = Math.max(0, Math.round(tokensUsed));
  const safeSwitches = Math.max(0, Math.round(switches));
  return {
    ...record,
    lastUsedAt: nowMs,
    dailyWindowDate: daily.date,
    requestsToday: daily.requestsToday + 1,
    tokensToday: daily.tokensToday + safeTokens,
    totalRequests: record.totalRequests + 1,
    totalTokens: record.totalTokens + safeTokens,
    accountSwitches: record.accountSwitches + safeSwitches,
  };
}
