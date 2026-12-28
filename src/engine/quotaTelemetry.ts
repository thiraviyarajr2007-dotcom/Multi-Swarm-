import {
  AccountFullTelemetry,
  AnalyticsSortKey,
  ConnectionHealth,
  ForecastSeriesPoint,
  GlobalSwarmTelemetry,
  SwarmAccount,
  SwarmUsageEvent,
  WindowKey,
  WindowTelemetrySnapshot,
} from '../types/swarm';

export const MIN_MS = 60 * 1000;
export const HR_MS = 60 * MIN_MS;
export const WINDOW_5H_MS = 5 * HR_MS;
export const WINDOW_8H_MS = 8 * HR_MS;
export const DAY_24H_MS = 24 * HR_MS;
export const WEEK_7D_MS = 7 * DAY_24H_MS;
export const MONTH_30D_MS = 30 * DAY_24H_MS;
const VELOCITY_LOOKBACK_MS = 30 * MIN_MS;
const COMPLEX_PROMPT_TOKENS = 16_000;

function clamp(n: number, min = 0, max = 100): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(min, Math.min(max, Math.round(n * 10) / 10));
}

export function formatExactCountdown(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return 'Ready';
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hrs = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (v: number) => String(v).padStart(2, '0');
  if (days > 0) return `${days}d ${pad(hrs)}h ${pad(mins)}m`;
  if (hrs > 0) return `${hrs}h ${pad(mins)}m ${pad(secs)}s`;
  return `${mins}m ${pad(secs)}s`;
}

export function formatLocalResetTime(targetMs: number, isMultiDay: boolean = false): string {
  if (!Number.isFinite(targetMs) || targetMs <= 0) return 'Now';
  const d = new Date(targetMs);
  const hrs = d.getHours();
  const mins = String(d.getMinutes()).padStart(2, '0');
  const ampm = hrs >= 12 ? 'PM' : 'AM';
  const hr12 = String(hrs % 12 || 12).padStart(2, '0');
  if (isMultiDay) {
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return `${dayNames[d.getDay()]} ${String(hrs).padStart(2, '0')}:${mins}`;
  }
  return `${hr12}:${mins} ${ampm}`;
}

export function formatTimeToEmpty(mins: number | null): string {
  if (mins === null || !Number.isFinite(mins)) return 'Stable';
  if (mins <= 0) return 'Depleted';
  if (mins < 60) {
    const r = Math.max(1, Math.round(mins));
    return `~${r} ${r === 1 ? 'min' : 'mins'}`;
  }
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  if (h >= 24) return '>24h';
  return m > 0 ? `~${h}h ${m}m` : `~${h}h`;
}

export function filterWindowEvents(events: SwarmUsageEvent[], windowMs: number, nowMs: number): SwarmUsageEvent[] {
  const cutoff = nowMs - windowMs;
  return events.filter((e) => e.timestamp > cutoff && e.timestamp <= nowMs + MIN_MS);
}

function makeWindowSnapshot(
  key: WindowKey,
  label: string,
  used: number,
  limit: number,
  events: SwarmUsageEvent[],
  windowMs: number,
  nowMs: number
): WindowTelemetrySnapshot {
  const safeLimit = Math.max(1, limit);
  const usedPct = clamp((used / safeLimit) * 100);
  const remainingPct = clamp(100 - usedPct);
  const oldest = events.length > 0 ? Math.min(...events.map((e) => e.timestamp)) : null;
  const resetAtMs = oldest !== null ? oldest + windowMs : nowMs;
  const resetInMs = oldest !== null ? Math.max(0, resetAtMs - nowMs) : 0;
  return {
    key,
    label,
    used,
    limit: safeLimit,
    remaining: Math.max(0, safeLimit - used),
    usedPct,
    remainingPct,
    resetInMs,
    resetCountdown: formatExactCountdown(resetInMs),
    resetLocalTime: oldest !== null ? formatLocalResetTime(resetAtMs, windowMs >= DAY_24H_MS * 2) : 'Fresh',
  };
}

export function computeAccountTelemetry(
  account: SwarmAccount,
  nowMs: number,
  safetyThresholdPct: number = 90
): AccountFullTelemetry {
  const e1m = filterWindowEvents(account.usageEvents, MIN_MS, nowMs);
  const e5h = filterWindowEvents(account.usageEvents, WINDOW_5H_MS, nowMs);
  const e8h = filterWindowEvents(account.usageEvents, WINDOW_8H_MS, nowMs);
  const e24h = filterWindowEvents(account.usageEvents, DAY_24H_MS, nowMs);
  const e7d = filterWindowEvents(account.usageEvents, WEEK_7D_MS, nowMs);
  const e30d = filterWindowEvents(account.usageEvents, MONTH_30D_MS, nowMs);
  const eVel = filterWindowEvents(account.usageEvents, VELOCITY_LOOKBACK_MS, nowMs);

  const sumTok = (arr: SwarmUsageEvent[]) => arr.reduce((s, e) => s + e.inputTokens + e.outputTokens, 0);
  const sumReq = (arr: SwarmUsageEvent[]) => arr.reduce((s, e) => s + e.requests, 0);
  const sumCost = (arr: SwarmUsageEvent[]) => arr.reduce((s, e) => s + e.costUsd, 0);

  const tok5h = sumTok(e5h);
  const tok8h = sumTok(e8h);
  const tok24h = sumTok(e24h);
  const tok7d = sumTok(e7d);
  const tok30d = sumTok(e30d);

  const windows: Record<WindowKey, WindowTelemetrySnapshot> = {
    rpm: makeWindowSnapshot('rpm', '1m RPM', sumReq(e1m), account.limits.rpm, e1m, MIN_MS, nowMs),
    tpm: makeWindowSnapshot('tpm', '1m TPM', sumTok(e1m), account.limits.tpm, e1m, MIN_MS, nowMs),
    window5h: makeWindowSnapshot('window5h', '5h Window', tok5h, account.limits.window5hTokens, e5h, WINDOW_5H_MS, nowMs),
    window8h: makeWindowSnapshot('window8h', '8h Window', tok8h, account.limits.window8hTokens, e8h, WINDOW_8H_MS, nowMs),
    daily24h: makeWindowSnapshot('daily24h', 'Daily 24h', tok24h, account.limits.dailyTokens, e24h, DAY_24H_MS, nowMs),
    weekly7d: makeWindowSnapshot('weekly7d', 'Weekly Cap', tok7d, account.limits.weeklyTokens, e7d, WEEK_7D_MS, nowMs),
    monthly30d: makeWindowSnapshot('monthly30d', 'Monthly Cap', tok30d, account.limits.monthlyTokens, e30d, MONTH_30D_MS, nowMs),
  };

  const bindingWindowCandidates = [
    windows.window5h,
    windows.window8h,
    windows.daily24h,
    windows.weekly7d,
  ];
  const bindingWindow = bindingWindowCandidates.reduce((tightest, cur) =>
    cur.usedPct > tightest.usedPct ? cur : tightest
  );

  const lookbackMins = VELOCITY_LOOKBACK_MS / MIN_MS;
  const tokensPerMinute = Math.round(sumTok(eVel) / lookbackMins);
  const creditsPerHourUsd = Math.round((sumCost(eVel) / lookbackMins) * 60 * 100) / 100;

  const isCooldown = account.cooldownUntil !== null && account.cooldownUntil > nowMs;
  const cooldownMs = isCooldown && account.cooldownUntil ? account.cooldownUntil - nowMs : 0;

  let effectiveHealth: ConnectionHealth = account.connectionHealth;
  let healthLabel = 'Connected';
  if (!account.enabled) {
    effectiveHealth = 'paused';
    healthLabel = 'Paused';
  } else if (account.connectionHealth === 'reauth-needed') {
    effectiveHealth = 'reauth-needed';
    healthLabel = 'Re-auth Needed';
  } else if (isCooldown) {
    effectiveHealth = 'cooldown';
    healthLabel = 'Cooldown';
  } else if (bindingWindow.usedPct >= 100) {
    effectiveHealth = 'cooldown';
    healthLabel = 'Exhausted';
  } else if (account.connectionHealth === 'syncing') {
    effectiveHealth = 'syncing';
    healthLabel = 'Syncing';
  } else if (bindingWindow.usedPct >= safetyThresholdPct) {
    healthLabel = 'Auto-Switch Ready';
  } else if (bindingWindow.usedPct >= 75) {
    healthLabel = 'High Burn';
  }

  const timeToEmptyMins =
    bindingWindow.remaining <= 0
      ? 0
      : tokensPerMinute > 0
        ? Math.round(bindingWindow.remaining / tokensPerMinute)
        : null;

  const estimatedPromptsRemaining =
    !account.enabled || isCooldown || effectiveHealth === 'reauth-needed'
      ? 0
      : Math.max(0, Math.floor(bindingWindow.remaining / COMPLEX_PROMPT_TOKENS));

  const nextResetInMs = isCooldown ? cooldownMs : windows.window5h.resetInMs || windows.daily24h.resetInMs;
  const nextResetTarget = nowMs + nextResetInMs;

  return {
    accountId: account.id,
    effectiveHealth,
    healthLabel,
    bindingPctLeft: bindingWindow.remainingPct,
    bindingUsedPct: bindingWindow.usedPct,
    windows,
    tokensPerMinute,
    creditsPerHourUsd,
    tokensToday: tok24h,
    tokensThisWeek: tok7d,
    inputTokensUsedToday: e24h.reduce((s, e) => s + e.inputTokens, 0),
    outputTokensUsedToday: e24h.reduce((s, e) => s + e.outputTokens, 0),
    costTodayUsd: Math.round(sumCost(e24h) * 1000) / 1000,
    timeToEmptyMins,
    timeToEmptyLabel: isCooldown ? `Cooldown ${formatExactCountdown(cooldownMs)}` : formatTimeToEmpty(timeToEmptyMins),
    estimatedPromptsRemaining,
    nextResetInMs,
    nextResetCountdown: formatExactCountdown(nextResetInMs),
    nextResetLocalTime: nextResetInMs > 0 ? formatLocalResetTime(nextResetTarget, nextResetInMs >= DAY_24H_MS * 2) : 'Ready',
    failoverTargetName: null,
  };
}

export function computeGlobalTelemetry(
  accounts: SwarmAccount[],
  nowMs: number,
  safetyThresholdPct: number = 90
): GlobalSwarmTelemetry {
  const byAccountId: Record<string, AccountFullTelemetry> = {};

  for (const acc of accounts) {
    byAccountId[acc.id] = computeAccountTelemetry(acc, nowMs, safetyThresholdPct);
  }

  // Assign nearest healthy failover target of same provider (or global best fallback)
  for (const acc of accounts) {
    const sameProviderBackup = accounts.find(
      (c) =>
        c.id !== acc.id &&
        c.provider === acc.provider &&
        c.enabled &&
        byAccountId[c.id].effectiveHealth === 'connected' &&
        byAccountId[c.id].bindingUsedPct < safetyThresholdPct
    );
    const anyBackup = accounts.find(
      (c) =>
        c.id !== acc.id &&
        c.enabled &&
        byAccountId[c.id].effectiveHealth === 'connected' &&
        byAccountId[c.id].bindingUsedPct < safetyThresholdPct
    );
    byAccountId[acc.id].failoverTargetName = sameProviderBackup?.name ?? anyBackup?.name ?? null;
  }

  let activeAccounts = 0;
  let healthyAccounts = 0;
  let warningAccounts = 0;
  let cooldownAccounts = 0;
  let reauthAccounts = 0;
  let ttftSum = 0;
  let tpsSum = 0;
  let perfCount = 0;
  let totalTokensPerMinute = 0;
  let totalCreditsRemainingUsd = 0;
  let totalCreditsPoolUsd = 0;
  let totalTokensRemaining = 0;
  let totalTokensToday = 0;
  let totalTokensThisWeek = 0;
  let totalPromptsRemaining = 0;
  let nextResetMs = Infinity;
  let nextResetAccountName: string | null = null;
  let nextResetLocalTime = 'Ready';

  for (const acc of accounts) {
    const t = byAccountId[acc.id];
    totalCreditsRemainingUsd += acc.credits.dollarCreditsRemaining;
    totalCreditsPoolUsd += acc.credits.dollarCreditsTotal;
    totalTokensRemaining += acc.credits.inputTokensRemaining + acc.credits.outputTokensRemaining;
    totalTokensToday += t.tokensToday;
    totalTokensThisWeek += t.tokensThisWeek;
    totalPromptsRemaining += t.estimatedPromptsRemaining;

    if (!acc.enabled) continue;
    totalTokensPerMinute += t.tokensPerMinute;

    if (t.effectiveHealth === 'reauth-needed') {
      reauthAccounts += 1;
    } else if (t.effectiveHealth === 'cooldown') {
      cooldownAccounts += 1;
    } else {
      activeAccounts += 1;
      ttftSum += acc.ttftMs;
      tpsSum += acc.tps;
      perfCount += 1;
      if (t.bindingUsedPct >= 75) warningAccounts += 1;
      else healthyAccounts += 1;
    }

    if (t.nextResetInMs > 0 && t.nextResetInMs < nextResetMs) {
      nextResetMs = t.nextResetInMs;
      nextResetAccountName = acc.name;
      nextResetLocalTime = t.nextResetLocalTime;
    }
  }

  const enabledCount = Math.max(1, accounts.filter((a) => a.enabled).length);
  const swarmHealthScore = Math.round(
    ((healthyAccounts + warningAccounts * 0.65) / enabledCount) * 100
  );

  // Build 120-minute burn forecast curve
  const forecastSeries: ForecastSeriesPoint[] = [];
  const enabledAccounts = accounts.filter((a) => a.enabled);
  const poolCap = Math.max(1, enabledAccounts.reduce((s, a) => s + a.limits.window5hTokens, 0));
  const primaries = enabledAccounts.filter((a) => a.priorityWeight <= 1);
  const primaryCap = Math.max(1, primaries.reduce((s, a) => s + a.limits.window5hTokens, 0));

  for (let offsetMin = 0; offsetMin <= 120; offsetMin += 10) {
    const dt = new Date(nowMs + offsetMin * MIN_MS);
    const label =
      offsetMin === 0
        ? 'Now'
        : `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;

    let poolLeft = 0;
    let primaryLeft = 0;
    let creditsLeft = 0;
    let predictedTokens = 0;

    for (const acc of enabledAccounts) {
      const t = byAccountId[acc.id];
      const resetHit = t.windows.window5h.resetInMs > 0 && t.windows.window5h.resetInMs <= offsetMin * MIN_MS;
      const baseRem = t.windows.window5h.remaining;
      const burn = t.effectiveHealth === 'cooldown' && !resetHit ? 0 : t.tokensPerMinute * 0.45;
      const projected = resetHit ? acc.limits.window5hTokens : Math.max(0, baseRem - burn * offsetMin);
      poolLeft += projected;
      if (acc.priorityWeight <= 1) primaryLeft += projected;
      creditsLeft += Math.max(0, acc.credits.dollarCreditsRemaining - (t.creditsPerHourUsd / 60) * offsetMin);
      predictedTokens += Math.round(burn * 10);
    }

    forecastSeries.push({
      offsetMin,
      label,
      poolPctLeft: Math.round((poolLeft / poolCap) * 100),
      primaryPctLeft: Math.round((primaryLeft / primaryCap) * 100),
      creditsLeftUsd: Math.round(creditsLeft * 100) / 100,
      predictedTokens,
    });
  }

  return {
    totalAccounts: accounts.length,
    activeAccounts,
    healthyAccounts,
    warningAccounts,
    cooldownAccounts,
    reauthAccounts,
    swarmHealthScore,
    avgTtftMs: perfCount > 0 ? Math.round(ttftSum / perfCount) : 0,
    avgTps: perfCount > 0 ? Math.round(tpsSum / perfCount) : 0,
    totalTokensPerMinute,
    totalCreditsRemainingUsd: Math.round(totalCreditsRemainingUsd * 100) / 100,
    totalCreditsPoolUsd: Math.round(totalCreditsPoolUsd * 100) / 100,
    totalTokensRemaining,
    totalTokensToday,
    totalTokensThisWeek,
    totalPromptsRemaining,
    nextResetAccountName,
    nextResetCountdown: Number.isFinite(nextResetMs) ? formatExactCountdown(nextResetMs) : 'Ready',
    nextResetLocalTime,
    forecastSeries,
    byAccountId,
  };
}

export function sortAccountsForAnalytics(
  accounts: SwarmAccount[],
  telemetry: Record<string, AccountFullTelemetry>,
  sortBy: AnalyticsSortKey
): SwarmAccount[] {
  return [...accounts].sort((a, b) => {
    const ta = telemetry[a.id];
    const tb = telemetry[b.id];
    switch (sortBy) {
      case 'credits':
        return b.credits.dollarCreditsRemaining - a.credits.dollarCreditsRemaining;
      case 'latency':
        return a.ttftMs - b.ttftMs;
      case 'reset': {
        const ra = ta?.nextResetInMs || Number.MAX_SAFE_INTEGER;
        const rb = tb?.nextResetInMs || Number.MAX_SAFE_INTEGER;
        return ra - rb;
      }
      case 'capacity':
        return (tb?.estimatedPromptsRemaining ?? 0) - (ta?.estimatedPromptsRemaining ?? 0);
    }
  });
}

export function recordSwarmUsage(
  account: SwarmAccount,
  inputTokens: number,
  outputTokens: number,
  costUsd: number,
  nowMs: number
): SwarmAccount {
  const pruned = filterWindowEvents(account.usageEvents, MONTH_30D_MS, nowMs);
  return {
    ...account,
    credits: {
      ...account.credits,
      dollarCreditsRemaining: Math.max(0, Math.round((account.credits.dollarCreditsRemaining - costUsd) * 10000) / 10000),
      inputTokensRemaining: Math.max(0, account.credits.inputTokensRemaining - inputTokens),
      outputTokensRemaining: Math.max(0, account.credits.outputTokensRemaining - outputTokens),
    },
    usageEvents: [
      ...pruned,
      { timestamp: nowMs, inputTokens, outputTokens, requests: 1, costUsd },
    ],
    lastSyncedAt: nowMs,
  };
}
