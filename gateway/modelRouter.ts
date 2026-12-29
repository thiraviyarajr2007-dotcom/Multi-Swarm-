import { ConnectedAccount } from '../src/engine/quotaMath.ts';
import {
  DEFAULT_PRE_SWITCH_PCT,
  rankAccountsForLane,
} from '../src/engine/predictiveScheduler.ts';
import {
  LayerExecutionPlan,
  SevenLayerAssignmentMap,
  classifyPromptComplexity,
  computeLayerAssignments,
} from '../src/engine/layerDirector.ts';
import { SwarmExecutionPreset } from '../src/engine/roleDispatcher.ts';

/**
 * Virtual swarm model aliases and OpenAI-compatible model routing.
 * Routes every external request cleanly through MasterLayerDirector and real connected accounts.
 */

export interface VirtualModelAlias {
  id: string;
  label: string;
  description: string;
  preset: SwarmExecutionPreset;
  multiAiBestAnswer: boolean;
  preferredLayer: 'auto' | 'director' | 'fast';
}

export const VIRTUAL_MODEL_ALIASES: readonly VirtualModelAlias[] = [
  {
    id: 'swarm/auto',
    label: 'Swarm Auto',
    description: 'Dynamic 7-layer routing via Team Director based on task complexity.',
    preset: 'balanced',
    multiAiBestAnswer: false,
    preferredLayer: 'auto',
  },
  {
    id: 'swarm/hyper',
    label: 'Swarm Hyper',
    description: 'Full parallel multi-account build with independent 2nd-AI checking.',
    preset: 'balanced',
    multiAiBestAnswer: false,
    preferredLayer: 'auto',
  },
  {
    id: 'swarm/max-free',
    label: 'Swarm Max Free',
    description: 'Prioritizes free and rolling-window accounts first (Google, Groq, OpenRouter, Ollama).',
    preset: 'max-free',
    multiAiBestAnswer: false,
    preferredLayer: 'auto',
  },
  {
    id: 'swarm/best-of-n',
    label: 'Swarm Best-of-N',
    description: 'Races top connected models in parallel and picks the strongest answer.',
    preset: 'quality-race',
    multiAiBestAnswer: true,
    preferredLayer: 'auto',
  },
  {
    id: 'swarm/director',
    label: 'Swarm Director (Layer 1)',
    description: 'Routes directly to your reserved strongest reasoning account.',
    preset: 'balanced',
    multiAiBestAnswer: false,
    preferredLayer: 'director',
  },
  {
    id: 'swarm/fast',
    label: 'Swarm Fast (Layer 4)',
    description: 'Routes straight to the fastest healthy low-latency connected account.',
    preset: 'max-speed',
    multiAiBestAnswer: false,
    preferredLayer: 'fast',
  },
] as const;

export interface OpenAIModelObject {
  id: string;
  object: 'model';
  created: number;
  owned_by: string;
  description?: string;
}

export interface GatewayRouteDecision {
  requestedModel: string;
  aliasId: string | null;
  isDirectPassThrough: boolean;
  directProviderGroup: string | null;
  preset: SwarmExecutionPreset;
  multiAiBestAnswer: boolean;
  layerPlan: LayerExecutionPlan;
  layerMap: SevenLayerAssignmentMap;
  targetAccount: ConnectedAccount | null;
  backupAccounts: ConnectedAccount[];
  routeReason: string;
}

/**
 * Checks whether a requested model string matches a key's allowedModels policy.
 * Supports exact matches, "*", and prefix wildcards such as "swarm/*" or "google/*".
 */
export function isModelAllowedByKey(requestedModel: string, allowedModels: string[]): boolean {
  if (!allowedModels || allowedModels.length === 0) return false;
  const target = requestedModel.trim().toLowerCase();
  if (!target) return false;

  for (const rawPattern of allowedModels) {
    const pattern = rawPattern.trim().toLowerCase();
    if (!pattern) continue;
    if (pattern === '*' || pattern === target) return true;
    if (pattern.endsWith('/*')) {
      const prefix = pattern.slice(0, -1); // includes trailing "/"
      if (target.startsWith(prefix)) return true;
    }
  }
  return false;
}

/**
 * Lists all virtual swarm aliases plus every currently connected real provider/model
 * in OpenAI-compatible GET /v1/models format.
 */
export function listGatewayModels(accounts: ConnectedAccount[]): {
  object: 'list';
  data: OpenAIModelObject[];
} {
  const nowSec = Math.floor(Date.now() / 1000);
  const data: OpenAIModelObject[] = VIRTUAL_MODEL_ALIASES.map((alias) => ({
    id: alias.id,
    object: 'model',
    created: nowSec,
    owned_by: 'quantapool-swarm',
    description: alias.description,
  }));

  const seenDirect = new Set<string>();
  for (const acc of accounts) {
    if (!acc.enabled) continue;
    const directId = `${acc.group}/${acc.model}`;
    if (seenDirect.has(directId.toLowerCase())) continue;
    seenDirect.add(directId.toLowerCase());
    data.push({
      id: directId,
      object: 'model',
      created: Math.floor((acc.createdAt || Date.now()) / 1000),
      owned_by: acc.group,
      description: `Connected account: ${acc.name}`,
    });
  }

  return { object: 'list', data };
}

/**
 * Resolves any OpenAI-compatible `model` value through MasterLayerDirector and live accounts.
 */
export function resolveGatewayModelRoute(params: {
  model: string;
  prompt: string;
  accounts: ConnectedAccount[];
  preSwitchPct?: number;
  nowMs?: number;
}): GatewayRouteDecision {
  const nowMs = params.nowMs ?? Date.now();
  const preSwitchPct = params.preSwitchPct ?? DEFAULT_PRE_SWITCH_PCT;
  const requested = params.model.trim() || 'swarm/auto';
  const lowered = requested.toLowerCase();
  const enabledCount = params.accounts.filter((a) => a.enabled).length;

  const matchedAlias = VIRTUAL_MODEL_ALIASES.find((a) => a.id === lowered) ?? null;

  if (matchedAlias) {
    const layerPlan = classifyPromptComplexity(
      params.prompt,
      matchedAlias.preset,
      matchedAlias.multiAiBestAnswer,
      enabledCount
    );
    const layerMap = computeLayerAssignments({
      accounts: params.accounts,
      preset: matchedAlias.preset,
      desiredBuilderLanes: layerPlan.desiredBuilderLanes,
      preSwitchPct,
      nowMs,
    });

    if (matchedAlias.preferredLayer === 'director') {
      return {
        requestedModel: requested,
        aliasId: matchedAlias.id,
        isDirectPassThrough: false,
        directProviderGroup: null,
        preset: matchedAlias.preset,
        multiAiBestAnswer: false,
        layerPlan: {
          ...layerPlan,
          activeLayers: [0, 1, 6],
          desiredBuilderLanes: 1,
          reason: 'Direct Layer 1 Team Director route using reserved reasoning slot.',
        },
        layerMap,
        targetAccount: layerMap.directorAccount,
        backupAccounts: layerMap.slots[1].backupAccounts,
        routeReason: layerMap.directorAccount
          ? `Layer 1 Director -> ${layerMap.directorAccount.name}`
          : 'No healthy reasoning account connected yet',
      };
    }

    if (matchedAlias.preferredLayer === 'fast') {
      const fastTarget = layerMap.slots[4].primaryAccount ?? layerMap.directorAccount;
      return {
        requestedModel: requested,
        aliasId: matchedAlias.id,
        isDirectPassThrough: false,
        directProviderGroup: null,
        preset: matchedAlias.preset,
        multiAiBestAnswer: false,
        layerPlan: {
          ...layerPlan,
          profile: 'quick-fix',
          activeLayers: [0, 1, 4, 6],
          desiredBuilderLanes: 1,
          enableBestOfNRace: false,
          enableParallelAudit: false,
          reason: 'Fast Layer 4 route picking lowest-latency healthy account.',
        },
        layerMap,
        targetAccount: fastTarget,
        backupAccounts: layerMap.slots[4].backupAccounts,
        routeReason: fastTarget
          ? `Layer 4 Fast -> ${fastTarget.name}`
          : 'No fast account connected yet',
      };
    }

    const primary =
      matchedAlias.id === 'swarm/max-free'
        ? layerMap.slots[4].primaryAccount ?? layerMap.directorAccount
        : layerMap.directorAccount ?? layerMap.slots[4].primaryAccount;
    const backups =
      matchedAlias.id === 'swarm/max-free'
        ? layerMap.slots[4].backupAccounts
        : layerMap.slots[1].backupAccounts;

    return {
      requestedModel: requested,
      aliasId: matchedAlias.id,
      isDirectPassThrough: false,
      directProviderGroup: null,
      preset: matchedAlias.preset,
      multiAiBestAnswer: matchedAlias.multiAiBestAnswer,
      layerPlan,
      layerMap,
      targetAccount: primary,
      backupAccounts: backups,
      routeReason: primary
        ? `${matchedAlias.label} (${layerPlan.profile}) -> ${primary.name}`
        : `No healthy account connected for ${matchedAlias.label}`,
    };
  }

  // Direct provider pass-through (e.g. "google/gemini-helium", "groq/llama-3.3-70b-versatile")
  const slashIdx = requested.indexOf('/');
  const providerGroup = slashIdx > 0 ? requested.slice(0, slashIdx).toLowerCase() : null;
  const modelFilter = slashIdx > 0 ? requested.slice(slashIdx + 1).toLowerCase() : lowered;

  const groupAccounts = params.accounts.filter((a) => {
    if (!a.enabled) return false;
    if (providerGroup && a.group.toLowerCase() !== providerGroup) return false;
    if (modelFilter && modelFilter !== '*') {
      return (
        a.model.toLowerCase() === modelFilter ||
        a.model.toLowerCase().includes(modelFilter) ||
        Boolean(providerGroup)
      );
    }
    return true;
  });

  const ranked = rankAccountsForLane({
    accounts: groupAccounts,
    purpose: 'builder',
    nowMs,
    preSwitchPct,
    preferSpeed: true,
  });

  // Prefer exact model match first among healthy candidates
  const exactMatch = ranked.find((c) => c.account.model.toLowerCase() === modelFilter);
  const chosen = exactMatch?.account ?? ranked[0]?.account ?? null;
  const backups = ranked.map((c) => c.account).filter((a) => a.id !== chosen?.id);

  const fallbackPlan = classifyPromptComplexity(params.prompt, 'max-speed', false, groupAccounts.length);
  const fallbackMap = computeLayerAssignments({
    accounts: params.accounts,
    preset: 'max-speed',
    desiredBuilderLanes: 1,
    preSwitchPct,
    nowMs,
  });

  return {
    requestedModel: requested,
    aliasId: null,
    isDirectPassThrough: true,
    directProviderGroup: providerGroup,
    preset: 'max-speed',
    multiAiBestAnswer: false,
    layerPlan: {
      ...fallbackPlan,
      activeLayers: [0, 1, 6],
      desiredBuilderLanes: 1,
      reason: `Direct pass-through route for ${requested}.`,
    },
    layerMap: fallbackMap,
    targetAccount: chosen,
    backupAccounts: backups,
    routeReason: chosen
      ? `Direct pass-through -> ${chosen.name} (${chosen.model})`
      : `No connected account matches "${requested}"`,
  };
}
