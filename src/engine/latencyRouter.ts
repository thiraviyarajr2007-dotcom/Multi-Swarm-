import {
  RoutingPresetId,
  SkillRoutingRule,
  SwarmAccount,
  SwarmModelSpec,
  SwarmSkillId,
} from '../types/swarm';
import { computeAccountTelemetry } from './quotaTelemetry';

export interface LatencyRouteCandidate {
  account: SwarmAccount;
  model: SwarmModelSpec;
  score: number;
  ttftMs: number;
  tps: number;
  headroomPct: number;
  costPer1k: number;
}

const PRESET_WEIGHTS: Record<RoutingPresetId, { skill: number; speed: number; quota: number; cost: number }> = {
  'auto-optimize': { skill: 42, speed: 24, quota: 24, cost: 10 },
  'fastest-speed': { skill: 22, speed: 58, quota: 16, cost: 4 },
  'save-quota': { skill: 20, speed: 12, quota: 42, cost: 26 },
};

export function rankCandidatesForSkill(
  accounts: SwarmAccount[],
  skillId: SwarmSkillId,
  rule: SkillRoutingRule | undefined,
  preset: RoutingPresetId,
  nowMs: number,
  safetyThresholdPct: number,
  excludeIds: Set<string> = new Set()
): LatencyRouteCandidate[] {
  const weights = PRESET_WEIGHTS[preset];
  const candidates: LatencyRouteCandidate[] = [];

  for (const account of accounts) {
    if (!account.enabled || excludeIds.has(account.id)) continue;
    const telemetry = computeAccountTelemetry(account, nowMs, safetyThresholdPct);
    if (telemetry.effectiveHealth === 'cooldown' || telemetry.effectiveHealth === 'reauth-needed') continue;
    if (telemetry.bindingUsedPct >= safetyThresholdPct) continue;

    const enabledModels = account.models.filter((m) => m.enabled);
    if (enabledModels.length === 0) continue;

    let chosenModel: SwarmModelSpec | undefined;
    if (rule && rule.preferredAccountId === account.id && rule.preferredModelId !== 'auto') {
      chosenModel = enabledModels.find((m) => m.id === rule.preferredModelId);
    }
    if (!chosenModel) {
      chosenModel =
        enabledModels.find((m) => m.skills.includes(skillId)) ?? enabledModels[0];
    }

    const skillMatch = chosenModel.skills.includes(skillId) ? 1 : 0.45;
    const providerRankIdx = rule ? rule.preferredProviders.indexOf(account.provider) : -1;
    const providerAffinity = providerRankIdx >= 0 ? Math.max(0.4, 1 - providerRankIdx * 0.14) : 0.35;
    const explicitPinBonus = rule?.preferredAccountId === account.id ? 35 : 0;

    // Speed normalized: 100ms TTFT -> 1.0, 900ms TTFT -> 0.15
    const speedScore = Math.max(0.1, Math.min(1, 1 - (chosenModel.baseTtftMs - 100) / 850));
    const quotaScore = telemetry.bindingPctLeft / 100;
    const costPer1k = (chosenModel.costPer1kInput + chosenModel.costPer1kOutput) / 2;
    const costScore = Math.max(0.05, Math.min(1, 1 - costPer1k / 0.01));
    const warmBonus = account.http2KeepAlive && account.poolState === 'warm' ? 6 : 0;

    const score =
      explicitPinBonus +
      warmBonus +
      (skillMatch * 0.6 + providerAffinity * 0.4) * weights.skill +
      speedScore * weights.speed +
      quotaScore * weights.quota +
      costScore * weights.cost -
      (account.priorityWeight - 1) * 3.5;

    candidates.push({
      account,
      model: chosenModel,
      score: Math.round(score * 10) / 10,
      ttftMs: chosenModel.baseTtftMs,
      tps: chosenModel.baseTps,
      headroomPct: telemetry.bindingPctLeft,
      costPer1k,
    });
  }

  return candidates.sort((a, b) => b.score - a.score);
}

export function selectBestForSkill(
  accounts: SwarmAccount[],
  skillId: SwarmSkillId,
  rule: SkillRoutingRule | undefined,
  preset: RoutingPresetId,
  nowMs: number,
  safetyThresholdPct: number,
  excludeIds: Set<string> = new Set()
): LatencyRouteCandidate | null {
  const ranked = rankCandidatesForSkill(
    accounts,
    skillId,
    rule,
    preset,
    nowMs,
    safetyThresholdPct,
    excludeIds
  );
  return ranked[0] ?? null;
}
