import { ConnectedAccount } from './quotaMath';
import {
  DEFAULT_PRE_SWITCH_PCT,
  distributeAcrossAccounts,
  rankAccountsForLane,
} from './predictiveScheduler';

export type SwarmExecutionPreset = 'max-free' | 'max-speed' | 'balanced' | 'quality-race';

export type SwarmRoleId = 'architect' | 'scout' | 'builder' | 'designer' | 'auditor' | 'verifier';

export type RoleOverrides = Partial<Record<SwarmRoleId, string>>;

export interface SwarmRoleAssignments {
  architect: ConnectedAccount | null;
  scout: ConnectedAccount | null;
  builders: ConnectedAccount[];
  designer: ConnectedAccount | null;
  auditor: ConnectedAccount | null;
  verifier: ConnectedAccount | null;
  distinctAuditorProvider: boolean;
  racerPool: ConnectedAccount[];
}

export const SWARM_PRESET_LABELS: Record<
  SwarmExecutionPreset,
  { label: string; shortLabel: string; description: string; maxBuilderLanes: number; raceCount: number }
> = {
  'max-free': {
    label: 'Max Free Power',
    shortLabel: 'Max Free Power',
    description: 'Prioritizes free-tier & rolling-limit accounts (Google, Groq, OpenRouter, Ollama).',
    maxBuilderLanes: 12,
    raceCount: 1,
  },
  'max-speed': {
    label: 'Fast',
    shortLabel: 'Fast',
    description: 'Prioritizes your fastest accounts for rapid single-pass builds.',
    maxBuilderLanes: 6,
    raceCount: 1,
  },
  balanced: {
    label: '10x Hyper-Swarm',
    shortLabel: 'Hyper-Swarm',
    description: 'Recommended — parallel builders + shared plan + independent 2nd AI check.',
    maxBuilderLanes: 15,
    raceCount: 1,
  },
  'quality-race': {
    label: 'Best-of-N Ultra',
    shortLabel: 'Best-of-N Ultra',
    description: 'Races up to 3 top models on architecture and picks the strongest answer.',
    maxBuilderLanes: 15,
    raceCount: 3,
  },
};

const FREE_FIRST_GROUPS = new Set(['google', 'groq', 'openrouter', 'ollama']);

function resolveOverride(
  accounts: ConnectedAccount[],
  overrideId: string | undefined,
  nowMs: number,
  preSwitchPct: number
): ConnectedAccount | null {
  if (!overrideId) return null;
  const found = accounts.find((a) => a.id === overrideId && a.enabled);
  if (!found) return null;
  if (found.cooldownUntil && found.cooldownUntil > nowMs) return null;
  // Also skip if user override already hit >= preSwitchPct limit so swarm never stalls
  if (found.cap5hTokens > 0 && found.usageEvents.length > 0) {
    const used = found.usageEvents
      .filter((e) => e.timestamp > nowMs - 5 * 3600 * 1000)
      .reduce((acc, e) => acc + e.totalTokens, 0);
    if ((used / found.cap5hTokens) * 100 >= preSwitchPct) return null;
  }
  return found;
}

/**
 * Dynamic Task-to-Agent Dispatcher mapping all 6 specialized roles across real connected accounts.
 * Supports 1-click presets (Max Free Power, 10x Hyper-Swarm, Best-of-N Ultra) + manual overrides.
 * Forces the Independent Auditor to a different provider family from Builders whenever >=2 exist.
 */
export function dispatchSwarmRoles(params: {
  accounts: ConnectedAccount[];
  preset: SwarmExecutionPreset;
  desiredBuilderLanes: number;
  roleOverrides?: RoleOverrides;
  nowMs?: number;
  preSwitchPct?: number;
}): SwarmRoleAssignments {
  const nowMs = params.nowMs ?? Date.now();
  const preSwitchPct = params.preSwitchPct ?? DEFAULT_PRE_SWITCH_PCT;
  const presetMeta = SWARM_PRESET_LABELS[params.preset];
  const laneCount = Math.max(1, Math.min(presetMeta.maxBuilderLanes, params.desiredBuilderLanes));
  const preferSpeed = params.preset === 'max-speed';
  const overrides = params.roleOverrides ?? {};

  // For "Max Free Power", prioritize free-tier & rolling-limit accounts whenever any exist
  const freeAccounts = params.accounts.filter((a) => a.enabled && FREE_FIRST_GROUPS.has(a.group));
  const effectivePool =
    params.preset === 'max-free' && freeAccounts.length > 0 ? freeAccounts : params.accounts;

  const archRanked = rankAccountsForLane({
    accounts: effectivePool,
    purpose: 'architecture',
    nowMs,
    preSwitchPct,
    preferSpeed,
  });
  const architect =
    resolveOverride(params.accounts, overrides.architect, nowMs, preSwitchPct) ??
    archRanked[0]?.account ??
    null;

  const scoutRanked = rankAccountsForLane({
    accounts: effectivePool,
    purpose: 'scout',
    nowMs,
    preSwitchPct,
  });
  const scout =
    resolveOverride(params.accounts, overrides.scout, nowMs, preSwitchPct) ??
    scoutRanked[0]?.account ??
    architect;

  const builderRanked = rankAccountsForLane({
    accounts: effectivePool,
    purpose: 'builder',
    nowMs,
    preSwitchPct,
    preferSpeed: true,
  });

  const builderOverride = resolveOverride(params.accounts, overrides.builder, nowMs, preSwitchPct);

  // Reserve reasoning/paid accounts for Architecture & Audit whenever fast/balanced builders exist
  const nonReasoningBuilders = builderRanked.filter((c) => c.metrics.tierClass !== 'reasoning');
  const otherGroupBuilders =
    architect && builderRanked.some((c) => c.account.group !== architect.group)
      ? builderRanked.filter((c) => c.account.group !== architect.group)
      : builderRanked;
  const builderPool = nonReasoningBuilders.length > 0 ? nonReasoningBuilders : otherGroupBuilders;
  const builders = builderOverride
    ? [
        builderOverride,
        ...distributeAcrossAccounts(
          builderPool.filter((c) => c.account.id !== builderOverride.id),
          Math.max(0, laneCount - 1)
        ),
      ]
    : distributeAcrossAccounts(builderPool, laneCount);
  const builderGroups = new Set(builders.map((b) => b.group));

  const designerRanked = rankAccountsForLane({
    accounts: effectivePool,
    purpose: 'design',
    nowMs,
    preSwitchPct,
    preferSpeed,
  });
  const designer =
    resolveOverride(params.accounts, overrides.designer, nowMs, preSwitchPct) ??
    designerRanked[0]?.account ??
    builders[0] ??
    architect;

  // Force different provider family for Independent Auditor whenever another healthy provider exists
  // Even in Max Free Power mode, check the full account pool if needed for cross-provider auditing
  const auditRanked = rankAccountsForLane({
    accounts: params.accounts,
    purpose: 'audit',
    nowMs,
    preSwitchPct,
    avoidGroups: builderGroups,
  });
  const auditor =
    resolveOverride(params.accounts, overrides.auditor, nowMs, preSwitchPct) ??
    auditRanked[0]?.account ??
    architect;
  const distinctAuditorProvider = Boolean(
    auditor && builderGroups.size > 0 && !builderGroups.has(auditor.group)
  );

  const verifierRanked = rankAccountsForLane({
    accounts: effectivePool,
    purpose: 'verify',
    nowMs,
    preSwitchPct,
    preferSpeed: true,
  });
  const verifier =
    resolveOverride(params.accounts, overrides.verifier, nowMs, preSwitchPct) ??
    verifierRanked[0]?.account ??
    builders[0] ??
    auditor;

  // Distinct provider models for Best-of-N Speculative Race
  const seenGroups = new Set<string>();
  const racerPool: ConnectedAccount[] = [];
  for (const cand of rankAccountsForLane({
    accounts: params.accounts,
    purpose: 'architecture',
    nowMs,
    preSwitchPct,
    preferSpeed,
  })) {
    if (racerPool.length >= Math.max(2, presetMeta.raceCount)) break;
    if (!seenGroups.has(cand.account.group) || params.accounts.length < 3) {
      racerPool.push(cand.account);
      seenGroups.add(cand.account.group);
    }
  }

  return {
    architect,
    scout,
    builders,
    designer,
    auditor,
    verifier,
    distinctAuditorProvider,
    racerPool,
  };
}
