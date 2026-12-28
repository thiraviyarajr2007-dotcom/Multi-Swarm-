import { ConnectedAccount, MIN_MS, computeAccountStats } from './quotaMath';

/**
 * Proactive Zero-Stall Multi-Account Scheduler.
 * Enforces the 85% Predictive Pre-Switch rule across RPM, TPM, 5h, 8h, daily, and weekly
 * windows while reserving scarce reasoning accounts for Wave 1 Architecture & Wave 3 Audit.
 */

export const DEFAULT_PRE_SWITCH_PCT = 85;

export interface AccountRuntimeMetrics {
  accountId: string;
  ewmaTokensPerSec: number | null;
  ewmaLatencyMs: number | null;
  rpmUsed: number;
  tpmUsed: number;
  bindingUsedPct: number | null;
  isCooling: boolean;
  isNearPreSwitch: boolean;
  tierClass: 'reasoning' | 'fast-free' | 'balanced';
}

const HIGH_REASONING_GROUPS = new Set(['anthropic', 'openai', 'deepseek']);
const FAST_FREE_GROUPS = new Set(['groq', 'google', 'openrouter', 'fireworks', 'mistral', 'ollama']);

export function classifyAccountTier(account: ConnectedAccount): AccountRuntimeMetrics['tierClass'] {
  const m = account.model.toLowerCase();
  if (
    HIGH_REASONING_GROUPS.has(account.group) ||
    m.includes('pro') ||
    m.includes('r1') ||
    m.includes('reason') ||
    m.includes('o3') ||
    m.includes('opus') ||
    m.includes('sonnet')
  ) {
    return 'reasoning';
  }
  if (
    FAST_FREE_GROUPS.has(account.group) ||
    m.includes('flash') ||
    m.includes('lite') ||
    m.includes('helium') ||
    m.includes('llama') ||
    m.includes('mini')
  ) {
    return 'fast-free';
  }
  return 'balanced';
}

export function measureAccountRuntime(
  account: ConnectedAccount,
  nowMs: number,
  preSwitchPct: number = DEFAULT_PRE_SWITCH_PCT
): AccountRuntimeMetrics {
  const stats = computeAccountStats(account, nowMs, preSwitchPct);

  // Live 1-minute RPM & TPM windows from real usageEvents
  const cutoff1m = nowMs - MIN_MS;
  let rpmUsed = 0;
  let tpmUsed = 0;
  let ewmaTps: number | null = null;
  let ewmaLat: number | null = null;

  for (let i = 0; i < account.usageEvents.length; i++) {
    const e = account.usageEvents[i];
    if (e.timestamp > cutoff1m && e.timestamp <= nowMs + MIN_MS) {
      rpmUsed += e.requests;
      tpmUsed += e.totalTokens;
    }
    if (e.latencyMs > 0) {
      ewmaLat = ewmaLat === null ? e.latencyMs : ewmaLat * 0.6 + e.latencyMs * 0.4;
      if (e.outputTokens > 0) {
        const tps = (e.outputTokens / e.latencyMs) * 1000;
        ewmaTps = ewmaTps === null ? tps : ewmaTps * 0.6 + tps * 0.4;
      }
    }
  }

  const isCooling = Boolean(account.cooldownUntil && account.cooldownUntil > nowMs) || stats.effectiveStatus === 'cooling';
  const isNearPreSwitch = stats.bindingUsedPct !== null && stats.bindingUsedPct >= preSwitchPct;

  return {
    accountId: account.id,
    ewmaTokensPerSec: ewmaTps !== null ? Math.round(ewmaTps * 10) / 10 : null,
    ewmaLatencyMs: ewmaLat !== null ? Math.round(ewmaLat) : null,
    rpmUsed,
    tpmUsed,
    bindingUsedPct: stats.bindingUsedPct,
    isCooling,
    isNearPreSwitch,
    tierClass: classifyAccountTier(account),
  };
}

export interface ScoredCandidate {
  account: ConnectedAccount;
  metrics: AccountRuntimeMetrics;
  score: number;
}

/**
 * Ranks healthy connected accounts for a given lane purpose.
 * Excludes cooling accounts AND proactively steers new waves away from >= 85% accounts.
 */
export function rankAccountsForLane(params: {
  accounts: ConnectedAccount[];
  purpose: 'architecture' | 'scout' | 'builder' | 'design' | 'audit' | 'verify';
  nowMs?: number;
  preSwitchPct?: number;
  excludeIds?: Set<string>;
  avoidGroups?: Set<string>;
  preferSpeed?: boolean;
}): ScoredCandidate[] {
  const nowMs = params.nowMs ?? Date.now();
  const preSwitchPct = params.preSwitchPct ?? DEFAULT_PRE_SWITCH_PCT;
  const exclude = params.excludeIds ?? new Set<string>();
  const avoidGroups = params.avoidGroups ?? new Set<string>();

  const out: ScoredCandidate[] = [];

  for (const account of params.accounts) {
    if (!account.enabled || exclude.has(account.id)) continue;
    const metrics = measureAccountRuntime(account, nowMs, preSwitchPct);
    if (metrics.isCooling || metrics.isNearPreSwitch) continue;

    // Force distinct provider family for independent audit whenever possible
    const sameAsBuilderPenalty = avoidGroups.has(account.group) ? -60 : 0;

    // Reserve reasoning/paid tier strictly for Architecture & Final Audit
    let tierScore = 0;
    if (params.purpose === 'architecture' || params.purpose === 'audit') {
      tierScore = metrics.tierClass === 'reasoning' ? 40 : metrics.tierClass === 'balanced' ? 24 : 16;
    } else if (params.purpose === 'builder' || params.purpose === 'verify') {
      tierScore = metrics.tierClass === 'fast-free' ? 42 : metrics.tierClass === 'balanced' ? 24 : 8;
    } else if (params.purpose === 'scout') {
      tierScore = account.isBuiltInServer ? 50 : account.group === 'google' ? 36 : 15;
    } else {
      // design
      tierScore =
        account.group === 'anthropic' || account.group === 'google'
          ? 34
          : metrics.tierClass === 'fast-free'
            ? 24
            : 20;
    }

    // Real measured speed score (defaults neutral if account has not been called yet)
    const speedScore =
      metrics.ewmaTokensPerSec !== null
        ? Math.min(35, metrics.ewmaTokensPerSec / 6)
        : metrics.ewmaLatencyMs !== null
          ? Math.max(0, 30 - metrics.ewmaLatencyMs / 250)
          : account.group === 'groq'
            ? 28
            : account.group === 'google'
              ? 22
              : 16;

    // Remaining headroom score
    const headroomScore = metrics.bindingUsedPct !== null ? ((100 - metrics.bindingUsedPct) / 100) * 25 : 22;

    // Light RPM back-pressure penalty so parallel fan-out spreads across accounts
    const rpmPenalty = Math.min(20, metrics.rpmUsed * 2.5);

    const speedWeight = params.preferSpeed ? 1.4 : 1.0;
    const score =
      tierScore + speedScore * speedWeight + headroomScore - rpmPenalty + sameAsBuilderPenalty;

    out.push({
      account,
      metrics,
      score: Math.round(score * 10) / 10,
    });
  }

  return out.sort((a, b) => b.score - a.score);
}

/**
 * Assigns up to `maxLanes` parallel tasks across healthy accounts round-robin style
 * so high-volume Wave 2 fan-out distributes evenly across all available accounts.
 */
export function distributeAcrossAccounts(
  candidates: ScoredCandidate[],
  laneCount: number
): ConnectedAccount[] {
  if (candidates.length === 0 || laneCount <= 0) return [];
  const assignments: ConnectedAccount[] = [];
  for (let i = 0; i < laneCount; i++) {
    assignments.push(candidates[i % candidates.length].account);
  }
  return assignments;
}
