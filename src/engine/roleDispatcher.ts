import { ConnectedAccount } from './quotaMath';
import {
  DEFAULT_PRE_SWITCH_PCT,
  distributeAcrossAccounts,
  rankAccountsForLane,
} from './predictiveScheduler';

export type SwarmExecutionPreset = 'max-speed' | 'balanced' | 'quality-race';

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
  'max-speed': {
    label: 'Fast',
    shortLabel: 'Fast',
    description: 'Prioritizes your fastest accounts for rapid single-pass builds.',
    maxBuilderLanes: 6,
    raceCount: 1,
  },
  balanced: {
    label: 'Hyper-Swarm',
    shortLabel: 'Hyper-Swarm',
    description: 'Recommended — parallel builders + shared contract + independent 2nd AI check.',
    maxBuilderLanes: 15,
    raceCount: 1,
  },
  'quality-race': {
    label: 'Best-of-N Ultra',
    shortLabel: 'Best-of-N Ultra',
    description: 'Races up to 3 top models on architecture and merges the strongest answer.',
    maxBuilderLanes: 15,
    raceCount: 3,
  },
};

/**
 * Dynamic Task-to-Agent Dispatcher mapping all 6 specialized roles across real connected accounts.
 * Forces the Independent Auditor to a different provider family from Builders whenever >=2 exist.
 */
export function dispatchSwarmRoles(params: {
  accounts: ConnectedAccount[];
  preset: SwarmExecutionPreset;
  desiredBuilderLanes: number;
  nowMs?: number;
  preSwitchPct?: number;
}): SwarmRoleAssignments {
  const nowMs = params.nowMs ?? Date.now();
  const preSwitchPct = params.preSwitchPct ?? DEFAULT_PRE_SWITCH_PCT;
  const presetMeta = SWARM_PRESET_LABELS[params.preset];
  const laneCount = Math.max(1, Math.min(presetMeta.maxBuilderLanes, params.desiredBuilderLanes));
  const preferSpeed = params.preset === 'max-speed';

  const archRanked = rankAccountsForLane({
    accounts: params.accounts,
    purpose: 'architecture',
    nowMs,
    preSwitchPct,
    preferSpeed,
  });
  const architect = archRanked[0]?.account ?? null;

  const scoutRanked = rankAccountsForLane({
    accounts: params.accounts,
    purpose: 'scout',
    nowMs,
    preSwitchPct,
  });
  const scout = scoutRanked[0]?.account ?? architect;

  const builderRanked = rankAccountsForLane({
    accounts: params.accounts,
    purpose: 'builder',
    nowMs,
    preSwitchPct,
    preferSpeed: true,
  });
  // Reserve reasoning/paid accounts for Architecture & Audit whenever fast/balanced builders exist
  const nonReasoningBuilders = builderRanked.filter((c) => c.metrics.tierClass !== 'reasoning');
  const otherGroupBuilders =
    architect && builderRanked.some((c) => c.account.group !== architect.group)
      ? builderRanked.filter((c) => c.account.group !== architect.group)
      : builderRanked;
  const builderPool = nonReasoningBuilders.length > 0 ? nonReasoningBuilders : otherGroupBuilders;
  const builders = distributeAcrossAccounts(builderPool, laneCount);
  const builderGroups = new Set(builders.map((b) => b.group));

  const designerRanked = rankAccountsForLane({
    accounts: params.accounts,
    purpose: 'design',
    nowMs,
    preSwitchPct,
    preferSpeed,
  });
  const designer = designerRanked[0]?.account ?? builders[0] ?? architect;

  // Force different provider family for Independent Auditor whenever another healthy provider exists
  const auditRanked = rankAccountsForLane({
    accounts: params.accounts,
    purpose: 'audit',
    nowMs,
    preSwitchPct,
    avoidGroups: builderGroups,
  });
  const auditor = auditRanked[0]?.account ?? architect;
  const distinctAuditorProvider = Boolean(
    auditor && builderGroups.size > 0 && !builderGroups.has(auditor.group)
  );

  const verifierRanked = rankAccountsForLane({
    accounts: params.accounts,
    purpose: 'verify',
    nowMs,
    preSwitchPct,
    preferSpeed: true,
  });
  const verifier = verifierRanked[0]?.account ?? builders[0] ?? auditor;

  // Distinct provider models for Best-of-N Speculative Race
  const seenGroups = new Set<string>();
  const racerPool: ConnectedAccount[] = [];
  for (const cand of archRanked) {
    if (racerPool.length >= Math.max(2, presetMeta.raceCount)) break;
    if (!seenGroups.has(cand.account.group) || archRanked.length < 3) {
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
