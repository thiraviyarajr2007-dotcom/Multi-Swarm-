export type ProviderGroupId =
  | 'google'
  | 'openai'
  | 'groq'
  | 'anthropic'
  | 'openrouter'
  | 'deepseek'
  | 'mistral'
  | 'together'
  | 'fireworks'
  | 'ollama'
  | 'custom';

export type AccountHealthState = 'ready' | 'switching-soon' | 'cooling' | 'error' | 'not-connected';

export interface UsageLogEvent {
  timestamp: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  requests: number;
  latencyMs: number;
  status: number;
}

export interface RateLimitSnapshot {
  remainingRequests: number | null;
  remainingTokens: number | null;
  limitRequests: number | null;
  limitTokens: number | null;
  resetAtMs: number | null;
  rawUpdatedAt: number;
}

export interface ConnectedAccount {
  id: string;
  name: string;
  group: ProviderGroupId;
  groupLabel: string;
  model: string;
  endpoint: string;
  emailOrHint: string;
  isBuiltInServer?: boolean;
  secretRefId: string | null;
  enabled: boolean;
  pinned: boolean;
  status: AccountHealthState;
  lastError: string | null;
  lastLatencyMs: number | null;
  cooldownUntil: number | null;
  // User-configured real caps (0 = unknown/unbounded until reported by headers)
  cap5hTokens: number;
  cap8hTokens: number;
  capDailyTokens: number;
  capWeeklyTokens: number;
  capDailyRequests: number;
  // Strictly real measured usage log (starts EMPTY [])
  usageEvents: UsageLogEvent[];
  rateLimitHeaders: RateLimitSnapshot | null;
  authMode?: 'oauth-google' | 'oauth-openrouter' | 'api-key' | 'local-bridge' | 'server-gemini';
  creditsRemainingUsd?: number | null;
  creditsLimitUsd?: number | null;
  creditsUsageUsd?: number | null;
  creditsUpdatedAt?: number | null;
  verifiedAt?: number | null;
  availableModelCount?: number | null;
  createdAt: number;
}

export interface RollingWindowResult {
  usedTokens: number;
  usedRequests: number;
  capTokens: number;
  usedPct: number | null; // null when no cap configured / not reported
  remainingPct: number | null;
  resetAtMs: number | null;
  resetInMs: number;
}

export interface AccountComputedStats {
  w5h: RollingWindowResult;
  w8h: RollingWindowResult;
  wDaily: RollingWindowResult;
  wWeekly: RollingWindowResult;
  totalRequests: number;
  totalTokensUsed: number;
  avgLatencyMs: number | null;
  tokensPerMin: number;
  bindingUsedPct: number | null;
  effectiveStatus: AccountHealthState;
}

export const MIN_MS = 60 * 1000;
export const HR_MS = 60 * MIN_MS;
export const WIN_5H_MS = 5 * HR_MS;
export const WIN_8H_MS = 8 * HR_MS;
export const WIN_24H_MS = 24 * HR_MS;
export const WIN_7D_MS = 7 * WIN_24H_MS;

function calcWindow(
  events: UsageLogEvent[],
  windowMs: number,
  capTokens: number,
  nowMs: number
): RollingWindowResult {
  const cutoff = nowMs - windowMs;
  let usedTokens = 0;
  let usedRequests = 0;
  let oldestTs: number | null = null;

  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.timestamp > cutoff && e.timestamp <= nowMs + MIN_MS) {
      usedTokens += e.totalTokens;
      usedRequests += e.requests;
      if (oldestTs === null || e.timestamp < oldestTs) oldestTs = e.timestamp;
    }
  }

  const hasCap = capTokens > 0;
  const usedPct = hasCap ? Math.min(100, Math.round((usedTokens / capTokens) * 1000) / 10) : null;
  const remainingPct = usedPct !== null ? Math.max(0, Math.round((100 - usedPct) * 10) / 10) : null;
  const resetAtMs = oldestTs !== null ? oldestTs + windowMs : null;
  const resetInMs = resetAtMs !== null ? Math.max(0, resetAtMs - nowMs) : 0;

  return { usedTokens, usedRequests, capTokens, usedPct, remainingPct, resetAtMs, resetInMs };
}

export function computeAccountStats(
  account: ConnectedAccount,
  nowMs: number,
  autoSwitchThresholdPct: number = 90
): AccountComputedStats {
  const w5h = calcWindow(account.usageEvents, WIN_5H_MS, account.cap5hTokens, nowMs);
  const w8h = calcWindow(account.usageEvents, WIN_8H_MS, account.cap8hTokens, nowMs);
  const wDaily = calcWindow(account.usageEvents, WIN_24H_MS, account.capDailyTokens, nowMs);
  const wWeekly = calcWindow(account.usageEvents, WIN_7D_MS, account.capWeeklyTokens, nowMs);

  let totalRequests = 0;
  let totalTokensUsed = 0;
  let latencySum = 0;
  let latencyCount = 0;
  let recent30mTokens = 0;
  const cutoff30 = nowMs - 30 * MIN_MS;

  for (let i = 0; i < account.usageEvents.length; i++) {
    const e = account.usageEvents[i];
    totalRequests += e.requests;
    totalTokensUsed += e.totalTokens;
    if (e.latencyMs > 0) {
      latencySum += e.latencyMs;
      latencyCount += 1;
    }
    if (e.timestamp > cutoff30 && e.timestamp <= nowMs + MIN_MS) {
      recent30mTokens += e.totalTokens;
    }
  }

  const pctCandidates = [w5h.usedPct, w8h.usedPct, wDaily.usedPct, wWeekly.usedPct].filter(
    (v): v is number => v !== null
  );
  const headerPct =
    account.rateLimitHeaders?.limitTokens && account.rateLimitHeaders.remainingTokens !== null
      ? Math.min(
          100,
          Math.round(
            ((account.rateLimitHeaders.limitTokens - account.rateLimitHeaders.remainingTokens) /
              account.rateLimitHeaders.limitTokens) *
              1000
          ) / 10
        )
      : null;
  if (headerPct !== null) pctCandidates.push(headerPct);

  const bindingUsedPct = pctCandidates.length > 0 ? Math.max(...pctCandidates) : null;

  let effectiveStatus: AccountHealthState = account.status;
  if (account.cooldownUntil && account.cooldownUntil > nowMs) {
    effectiveStatus = 'cooling';
  } else if (!account.enabled) {
    effectiveStatus = 'not-connected';
  } else if (bindingUsedPct !== null && bindingUsedPct >= autoSwitchThresholdPct) {
    effectiveStatus = 'switching-soon';
  } else if (account.status === 'cooling' && (!account.cooldownUntil || account.cooldownUntil <= nowMs)) {
    effectiveStatus = 'ready';
  }

  return {
    w5h,
    w8h,
    wDaily,
    wWeekly,
    totalRequests,
    totalTokensUsed,
    avgLatencyMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : null,
    tokensPerMin: Math.round((recent30mTokens / 30) * 10) / 10,
    bindingUsedPct,
    effectiveStatus,
  };
}

export function formatFriendlyCountdown(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return 'No active window';
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hrs = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}d ${hrs}h`;
  if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function formatFriendlyClock(targetMs: number | null): string {
  if (!targetMs || targetMs <= 0) return '—';
  try {
    return new Date(targetMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '—';
  }
}

/**
 * Parses real HTTP rate-limit headers from Groq, OpenAI, OpenRouter, Anthropic, etc.
 */
export function parseRateLimitHeaders(
  headers: Record<string, string>,
  nowMs: number = Date.now()
): RateLimitSnapshot | null {
  if (!headers || Object.keys(headers).length === 0) return null;

  const pickNum = (...keys: string[]): number | null => {
    for (const k of keys) {
      const v = headers[k];
      if (v !== undefined) {
        const n = Number(v);
        if (Number.isFinite(n) && n >= 0) return n;
      }
    }
    return null;
  };

  const remainingRequests = pickNum(
    'x-ratelimit-remaining-requests',
    'anthropic-ratelimit-requests-remaining'
  );
  const remainingTokens = pickNum(
    'x-ratelimit-remaining-tokens',
    'anthropic-ratelimit-tokens-remaining'
  );
  const limitRequests = pickNum('x-ratelimit-limit-requests', 'anthropic-ratelimit-requests-limit');
  const limitTokens = pickNum('x-ratelimit-limit-tokens', 'anthropic-ratelimit-tokens-limit');

  let resetAtMs: number | null = null;
  const retryAfter = headers['retry-after'];
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs) && secs >= 0) {
      resetAtMs = nowMs + secs * 1000;
    } else {
      const dt = Date.parse(retryAfter);
      if (Number.isFinite(dt)) resetAtMs = dt;
    }
  } else {
    const resetReq =
      headers['x-ratelimit-reset-requests'] ||
      headers['x-ratelimit-reset-tokens'] ||
      headers['anthropic-ratelimit-requests-reset'];
    if (resetReq) {
      const dt = Date.parse(resetReq);
      if (Number.isFinite(dt)) {
        resetAtMs = dt;
      } else {
        // Parse compact durations like "2m30s", "12s", "450ms"
        let msAdd = 0;
        const m = resetReq.match(/(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?/);
        if (m) {
          msAdd += Number(m[1] ?? 0) * HR_MS;
          msAdd += Number(m[2] ?? 0) * MIN_MS;
          msAdd += Number(m[3] ?? 0) * 1000;
          if (msAdd > 0) resetAtMs = nowMs + Math.round(msAdd);
        }
      }
    }
  }

  if (
    remainingRequests === null &&
    remainingTokens === null &&
    limitRequests === null &&
    limitTokens === null &&
    resetAtMs === null
  ) {
    return null;
  }

  return {
    remainingRequests,
    remainingTokens,
    limitRequests,
    limitTokens,
    resetAtMs,
    rawUpdatedAt: nowMs,
  };
}

export function computeRealPoolSummary(
  accounts: ConnectedAccount[],
  nowMs: number,
  autoSwitchThresholdPct: number = 90
): {
  totalCount: number;
  readyCount: number;
  coolingCount: number;
  totalRequestsLogged: number;
  totalTokensLogged: number;
  avgLatencyMs: number | null;
  estimatedHoursLeft: number | null;
} {
  let readyCount = 0;
  let coolingCount = 0;
  let totalRequestsLogged = 0;
  let totalTokensLogged = 0;
  let latencySum = 0;
  let latencyCount = 0;
  let totalTokensRemaining = 0;
  let totalBurnPerMin = 0;

  for (const acc of accounts) {
    const st = computeAccountStats(acc, nowMs, autoSwitchThresholdPct);
    if (st.effectiveStatus === 'ready' || st.effectiveStatus === 'switching-soon') {
      readyCount += 1;
    } else if (st.effectiveStatus === 'cooling') {
      coolingCount += 1;
    }
    totalRequestsLogged += st.totalRequests;
    totalTokensLogged += st.totalTokensUsed;
    totalBurnPerMin += st.tokensPerMin;
    if (st.avgLatencyMs !== null) {
      latencySum += st.avgLatencyMs;
      latencyCount += 1;
    }
    if (acc.cap5hTokens > 0) {
      totalTokensRemaining += Math.max(0, acc.cap5hTokens - st.w5h.usedTokens);
    }
  }

  const estimatedHoursLeft =
    totalTokensRemaining > 0 && totalBurnPerMin > 0
      ? Math.round((totalTokensRemaining / (totalBurnPerMin * 60)) * 10) / 10
      : null;

  return {
    totalCount: accounts.length,
    readyCount,
    coolingCount,
    totalRequestsLogged,
    totalTokensLogged,
    avgLatencyMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : null,
    estimatedHoursLeft,
  };
}

/**
 * Selects the optimal next healthy account avoiding cooling or near-limit entries.
 */
export function selectNextHealthyAccount(
  accounts: ConnectedAccount[],
  opts: {
    excludeIds?: Set<string>;
    preferredGroup?: ProviderGroupId;
    nowMs: number;
    autoSwitchThresholdPct: number;
  }
): ConnectedAccount | null {
  const exclude = opts.excludeIds ?? new Set<string>();
  const eligible = accounts
    .filter((a) => a.enabled && !exclude.has(a.id))
    .map((account) => ({
      account,
      stats: computeAccountStats(account, opts.nowMs, opts.autoSwitchThresholdPct),
    }))
    .filter(
      ({ stats }) =>
        stats.effectiveStatus !== 'cooling' &&
        stats.effectiveStatus !== 'not-connected' &&
        (stats.bindingUsedPct === null || stats.bindingUsedPct < opts.autoSwitchThresholdPct)
    );

  if (eligible.length === 0) return null;

  eligible.sort((a, b) => {
    const prefA = opts.preferredGroup && a.account.group === opts.preferredGroup ? 1 : 0;
    const prefB = opts.preferredGroup && b.account.group === opts.preferredGroup ? 1 : 0;
    if (prefA !== prefB) return prefB - prefA;
    // Prefer lower measured latency when available, else pinned
    const usedA = a.stats.bindingUsedPct ?? 0;
    const usedB = b.stats.bindingUsedPct ?? 0;
    if (Math.abs(usedA - usedB) > 15) return usedA - usedB;
    const latA = a.stats.avgLatencyMs ?? 99999;
    const latB = b.stats.avgLatencyMs ?? 99999;
    return latA - latB;
  });

  return eligible[0].account;
}
