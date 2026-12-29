import {
  ExecutionComplexityProfile,
  LAYER_1_RESERVED_PCT,
  LayerId,
  LayerOverrides,
  RESERVED_REASONING_FLOOR_PCT,
  SWARM_LAYERS,
} from '../config/swarmLayers.ts';
import { ConnectedAccount } from './quotaMath.ts';
import {
  DEFAULT_PRE_SWITCH_PCT,
  ScoredCandidate,
  classifyAccountTier,
  distributeAcrossAccounts,
  measureAccountRuntime,
  rankAccountsForLane,
} from './predictiveScheduler.ts';
import { SwarmExecutionPreset } from './roleDispatcher.ts';
import { InterfaceContractTask } from './swarmBlackboard.ts';

/**
 * Dynamic 7-Layer Controller & Self-Repair Engine (MasterLayerDirector).
 * - Auto-selects the minimal optimal layer graph per prompt complexity.
 * - Permanently reserves the strongest reasoning account slot for Layer 1 Director.
 * - Reserves 20-30% capacity on top reasoning accounts strictly for Layers 1, 3, and 5.
 * - Enforces Zero File-Collision across parallel Layer 4 lanes.
 * - Enforces cross-vendor diversity between Layer 4 Builders and Layer 5 Auditor.
 * - Dynamically repairs failing/429/timeout layers without losing Blackboard state.
 * 100% real connected accounts only — zero mock/fake data.
 */

export interface LayerExecutionPlan {
  profile: ExecutionComplexityProfile;
  activeLayers: LayerId[];
  desiredBuilderLanes: number;
  enableBestOfNRace: boolean;
  enableParallelAudit: boolean;
  reason: string;
}

export interface LayerAssignmentSlot {
  layerId: LayerId;
  primaryAccount: ConnectedAccount | null;
  assignedAccounts: ConnectedAccount[];
  backupAccounts: ConnectedAccount[];
  isManualOverride: boolean;
  reservedPoolLocked: boolean;
  reservedPct: number;
  distinctFromLayer4: boolean;
  statusNote: string;
}

export interface SevenLayerAssignmentMap {
  directorAccount: ConnectedAccount | null;
  directorReservedAccountId: string | null;
  reasoningReservePct: number;
  slots: Record<LayerId, LayerAssignmentSlot>;
  distinctAuditVsBuild: boolean;
}

export interface FileOwnershipPartitionResult {
  tasks: InterfaceContractTask[];
  resolvedCollisions: Array<{
    file: string;
    keptByTaskId: string;
    removedFromTaskId: string;
  }>;
  hasZeroCollisions: boolean;
}

export interface LayerRepairEvent {
  id: string;
  layerId: LayerId;
  taskTitle: string;
  failedAccountName: string;
  replacementAccountName: string | null;
  reason: string;
  strategy: 'reroute-account' | 'micro-fix-pass' | 'degrade-gracefully';
  timestamp: number;
}

const FREE_FIRST_GROUPS = new Set(['google', 'groq', 'openrouter', 'ollama']);

const FULL_PROJECT_RE =
  /\b(full[- ]?stack|entire app|from scratch|architecture|platform|multi[- ]?(?:page|tenant|agent|swarm)|dashboard|saas|database|authentication|oauth|end[- ]?to[- ]?end|refactor.*entire|complete.*project|production[- ]?ready|system design)\b/i;

const QUICK_FIX_RE =
  /\b(typo|rename|small tweak|one[- ]?line|quick fix|minor fix|change color|adjust padding|fix wording|update label|tiny bug|hotfix|spelling|css tweak)\b/i;

/**
 * Classifies an incoming prompt and selects the minimal optimal 7-layer execution graph.
 */
export function classifyPromptComplexity(
  prompt: string,
  preset: SwarmExecutionPreset = 'balanced',
  multiAiBestAnswer = false,
  enabledAccountCount = 1
): LayerExecutionPlan {
  const text = prompt.trim();
  const wordCount = text ? text.split(/\s+/).length : 0;

  if (preset === 'quality-race' || multiAiBestAnswer) {
    return {
      profile: 'full-project',
      activeLayers: [0, 1, 2, 3, 4, 5, 6],
      desiredBuilderLanes: Math.min(15, Math.max(5, enabledAccountCount)),
      enableBestOfNRace: true,
      enableParallelAudit: true,
      reason: 'Best-of-N planning requested — activated all 7 layers with parallel cross-audit.',
    };
  }

  if (
    (QUICK_FIX_RE.test(text) && wordCount <= 28) ||
    (wordCount > 0 && wordCount <= 8 && !FULL_PROJECT_RE.test(text) && preset === 'max-speed')
  ) {
    return {
      profile: 'quick-fix',
      activeLayers: [0, 1, 4, 6],
      desiredBuilderLanes: 1,
      enableBestOfNRace: false,
      enableParallelAudit: false,
      reason: 'Short focused fix — skipped heavy planning & audit for fastest turnaround.',
    };
  }

  if (FULL_PROJECT_RE.test(text) || wordCount >= 45) {
    const laneTarget = preset === 'max-speed' ? 6 : Math.min(15, Math.max(6, enabledAccountCount));
    return {
      profile: 'full-project',
      activeLayers: [0, 1, 2, 3, 4, 5, 6],
      desiredBuilderLanes: laneTarget,
      enableBestOfNRace: preset !== 'max-speed',
      enableParallelAudit: true,
      reason: 'Complex multi-part project — activated all 7 layers with optional race planning.',
    };
  }

  // Default: Feature Build (Layers 0 -> 1 -> 2 -> 3 -> 4 (3-6 lanes) -> 5 -> 6)
  const featureLanes =
    preset === 'max-free'
      ? Math.min(6, Math.max(3, enabledAccountCount))
      : preset === 'max-speed'
        ? Math.min(4, Math.max(2, enabledAccountCount))
        : Math.min(6, Math.max(3, enabledAccountCount));

  return {
    profile: 'feature-build',
    activeLayers: [0, 1, 2, 3, 4, 5, 6],
    desiredBuilderLanes: featureLanes,
    enableBestOfNRace: false,
    enableParallelAudit: true,
    reason: 'Feature build — running all 7 layers with balanced parallel lanes.',
  };
}

function normalizeFilePath(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/+/g, '/')
    .toLowerCase();
}

/**
 * Enforces Zero File-Collision strictly before Layer 4 parallel builders launch.
 * Every normalized file path is owned by at most ONE task.
 */
export function partitionFileOwnership(tasks: InterfaceContractTask[]): FileOwnershipPartitionResult {
  const claimed = new Map<string, string>(); // normalized path -> task.id
  const resolvedCollisions: FileOwnershipPartitionResult['resolvedCollisions'] = [];

  const sanitized: InterfaceContractTask[] = tasks.map((task) => {
    const uniqueOwned: string[] = [];
    const seenInTask = new Set<string>();

    for (const rawFile of task.ownedFiles) {
      const trimmed = rawFile.trim();
      if (!trimmed) continue;
      const norm = normalizeFilePath(trimmed);
      if (seenInTask.has(norm)) continue;
      seenInTask.add(norm);

      const existingOwner = claimed.get(norm);
      if (existingOwner && existingOwner !== task.id) {
        resolvedCollisions.push({
          file: trimmed,
          keptByTaskId: existingOwner,
          removedFromTaskId: task.id,
        });
        continue;
      }

      claimed.set(norm, task.id);
      uniqueOwned.push(trimmed);
    }

    // If every file was claimed by another lane, give it a disjoint module-scoped path label
    const finalFiles =
      uniqueOwned.length > 0 || task.ownedFiles.length === 0
        ? uniqueOwned
        : [`scope/${task.id.replace(/[^a-z0-9_-]/gi, '-')}.module.ts`];

    if (uniqueOwned.length === 0 && task.ownedFiles.length > 0) {
      const fallbackNorm = normalizeFilePath(finalFiles[0]);
      claimed.set(fallbackNorm, task.id);
    }

    return {
      ...task,
      ownedFiles: finalFiles,
    };
  });

  // Verify zero collisions mathematically
  const verify = new Set<string>();
  let hasZeroCollisions = true;
  for (const t of sanitized) {
    for (const f of t.ownedFiles) {
      const norm = normalizeFilePath(f);
      if (verify.has(norm)) {
        hasZeroCollisions = false;
      }
      verify.add(norm);
    }
  }

  return {
    tasks: sanitized,
    resolvedCollisions,
    hasZeroCollisions,
  };
}

function resolveLayerOverride(
  accounts: ConnectedAccount[],
  overrideId: string | undefined,
  nowMs: number,
  preSwitchPct: number
): ConnectedAccount | null {
  if (!overrideId) return null;
  const found = accounts.find((a) => a.id === overrideId && a.enabled);
  if (!found) return null;
  const metrics = measureAccountRuntime(found, nowMs, preSwitchPct);
  if (metrics.isCooling || metrics.isNearPreSwitch) return null;
  return found;
}

/**
 * Checks whether a reasoning account still has capacity ABOVE the reserved floor (20-30%)
 * before allowing bulk Layer 4 work to consume it.
 */
function hasBulkHeadroomBeyondReserve(
  account: ConnectedAccount,
  nowMs: number,
  preSwitchPct: number,
  reservedPct: number
): boolean {
  if (classifyAccountTier(account) !== 'reasoning') return true;
  const metrics = measureAccountRuntime(account, nowMs, preSwitchPct);
  if (metrics.bindingUsedPct === null) return true;
  const bulkCeiling = Math.max(10, 100 - reservedPct);
  return metrics.bindingUsedPct < bulkCeiling;
}

function dedupeAccounts(list: ConnectedAccount[]): ConnectedAccount[] {
  const seen = new Set<string>();
  const out: ConnectedAccount[] = [];
  for (const a of list) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    out.push(a);
  }
  return out;
}

/**
 * Builds the live 7-Layer Team Assignment Map from real connected accounts only.
 * Enforces:
 *  - Layer 1 Director pinned to strongest reasoning account with a dedicated reserved slot
 *    (never consumed by Layer 4 bulk builders whenever >=2 healthy accounts exist).
 *  - 25-30% reasoning reserve protected from Layer 4 bulk consumption.
 *  - Cross-vendor diversity between Layer 4 builders and Layer 5 CrossProviderAuditor.
 *  - Ordered backup chains for every active cloud layer.
 */
export function computeLayerAssignments(params: {
  accounts: ConnectedAccount[];
  preset: SwarmExecutionPreset;
  desiredBuilderLanes?: number;
  layerOverrides?: LayerOverrides;
  nowMs?: number;
  preSwitchPct?: number;
}): SevenLayerAssignmentMap {
  const nowMs = params.nowMs ?? Date.now();
  const preSwitchPct = params.preSwitchPct ?? DEFAULT_PRE_SWITCH_PCT;
  const overrides = params.layerOverrides ?? {};
  const laneCount = Math.max(1, Math.min(15, params.desiredBuilderLanes ?? 6));

  const freeAccounts = params.accounts.filter((a) => a.enabled && FREE_FIRST_GROUPS.has(a.group));
  const effectivePool =
    params.preset === 'max-free' && freeAccounts.length > 0 ? freeAccounts : params.accounts;

  // --- Layer 1: Always-On Team Director (Dedicated Reserved Slot) ---
  const l1Ranked = rankAccountsForLane({
    accounts: params.accounts,
    purpose: 'architecture',
    nowMs,
    preSwitchPct,
    preferSpeed: false,
  });
  const l1Override = resolveLayerOverride(params.accounts, overrides[1], nowMs, preSwitchPct);
  const directorAccount = l1Override ?? l1Ranked[0]?.account ?? null;
  const directorReservedAccountId = directorAccount?.id ?? null;
  const l1Backups = l1Ranked
    .map((c) => c.account)
    .filter((a) => a.id !== directorAccount?.id);

  // --- Layer 2: Skill & Context (Web Research & Local Guide Binder) ---
  const l2Ranked = rankAccountsForLane({
    accounts: effectivePool,
    purpose: 'scout',
    nowMs,
    preSwitchPct,
  });
  const l2Override = resolveLayerOverride(params.accounts, overrides[2], nowMs, preSwitchPct);
  const l2Primary = l2Override ?? l2Ranked[0]?.account ?? directorAccount;
  const l2Backups = dedupeAccounts([
    ...l2Ranked.map((c) => c.account),
    ...l1Ranked.map((c) => c.account),
  ]).filter((a) => a.id !== l2Primary?.id);

  // --- Layer 3: Contract Lock (ChiefArchitect + DesignSystemsLead) ---
  const l3Ranked = rankAccountsForLane({
    accounts: params.accounts,
    purpose: 'architecture',
    nowMs,
    preSwitchPct,
    preferSpeed: params.preset === 'max-speed',
  });
  const l3Override = resolveLayerOverride(params.accounts, overrides[3], nowMs, preSwitchPct);
  const l3Primary = l3Override ?? l3Ranked[0]?.account ?? directorAccount;
  const l3Backups = l3Ranked
    .map((c) => c.account)
    .filter((a) => a.id !== l3Primary?.id);

  // --- Layer 4: Parallel Build Swarm (strictly avoids Layer 1 reserved slot & reasoning reserve floor) ---
  const l4AllRanked = rankAccountsForLane({
    accounts: effectivePool,
    purpose: 'builder',
    nowMs,
    preSwitchPct,
    preferSpeed: true,
  });

  // Strict Layer 1 reserved pool isolation: exclude director slot whenever any other healthy account exists
  const l4WithoutDirector: ScoredCandidate[] = directorReservedAccountId
    ? l4AllRanked.filter((c) => c.account.id !== directorReservedAccountId)
    : l4AllRanked;
  const l4IsolationPool = l4WithoutDirector.length > 0 ? l4WithoutDirector : l4AllRanked;

  // Enforce 25% reasoning capacity reserve & prefer non-reasoning fast pools for bulk work
  const l4NonReasoning = l4IsolationPool.filter((c) => c.metrics.tierClass !== 'reasoning');
  const l4AboveReserve = l4IsolationPool.filter((c) =>
    hasBulkHeadroomBeyondReserve(c.account, nowMs, preSwitchPct, RESERVED_REASONING_FLOOR_PCT)
  );
  const l4Pool =
    l4NonReasoning.length > 0
      ? l4NonReasoning
      : l4AboveReserve.length > 0
        ? l4AboveReserve
        : l4IsolationPool;

  const l4Override = resolveLayerOverride(params.accounts, overrides[4], nowMs, preSwitchPct);
  const l4Assigned = l4Override
    ? dedupeAccounts([
        l4Override,
        ...distributeAcrossAccounts(
          l4Pool.filter((c) => c.account.id !== l4Override.id),
          Math.max(0, laneCount - 1)
        ),
      ])
    : distributeAcrossAccounts(l4Pool, laneCount);
  const l4Primary = l4Assigned[0] ?? null;
  const l4Groups = new Set(l4Assigned.map((a) => a.group));
  const l4Backups = dedupeAccounts([
    ...l4IsolationPool.map((c) => c.account),
    ...l4AllRanked.map((c) => c.account),
  ]).filter((a) => !l4Assigned.some((x) => x.id === a.id));

  // --- Layer 5: Adversarial Cross-Provider Audit & Self-Heal ---
  // Always searches FULL account pool so cross-vendor diversity works even in Max Free mode
  const l5Ranked = rankAccountsForLane({
    accounts: params.accounts,
    purpose: 'audit',
    nowMs,
    preSwitchPct,
    avoidGroups: l4Groups,
  });
  const l5Override = resolveLayerOverride(params.accounts, overrides[5], nowMs, preSwitchPct);
  const l5CrossVendorFirst = l5Ranked.find((c) => l4Groups.size > 0 && !l4Groups.has(c.account.group));
  const l5Primary = l5Override ?? l5CrossVendorFirst?.account ?? l5Ranked[0]?.account ?? directorAccount;
  const distinctAuditVsBuild = Boolean(
    l5Primary && l4Groups.size > 0 && !l4Groups.has(l5Primary.group)
  );
  const l5Backups = dedupeAccounts([
    ...l5Ranked.map((c) => c.account),
    ...l1Ranked.map((c) => c.account),
  ]).filter((a) => a.id !== l5Primary?.id);

  const slots: Record<LayerId, LayerAssignmentSlot> = {
    0: {
      layerId: 0,
      primaryAccount: null,
      assignedAccounts: [],
      backupAccounts: [],
      isManualOverride: false,
      reservedPoolLocked: false,
      reservedPct: 0,
      distinctFromLayer4: false,
      statusNote: 'Runs locally on your device',
    },
    1: {
      layerId: 1,
      primaryAccount: directorAccount,
      assignedAccounts: directorAccount ? [directorAccount] : [],
      backupAccounts: l1Backups,
      isManualOverride: Boolean(l1Override),
      reservedPoolLocked: Boolean(directorAccount),
      reservedPct: LAYER_1_RESERVED_PCT,
      distinctFromLayer4: Boolean(directorAccount && !l4Assigned.some((a) => a.id === directorAccount.id)),
      statusNote: directorAccount
        ? `Reserved slot · ${LAYER_1_RESERVED_PCT}% capacity kept for Director`
        : 'Connect an account to activate Team Director',
    },
    2: {
      layerId: 2,
      primaryAccount: l2Primary,
      assignedAccounts: l2Primary ? [l2Primary] : [],
      backupAccounts: l2Backups,
      isManualOverride: Boolean(l2Override),
      reservedPoolLocked: false,
      reservedPct: 0,
      distinctFromLayer4: false,
      statusNote: l2Primary ? 'Web research + local SKILL.md guides' : 'Local guides only until connected',
    },
    3: {
      layerId: 3,
      primaryAccount: l3Primary,
      assignedAccounts: l3Primary ? [l3Primary] : [],
      backupAccounts: l3Backups,
      isManualOverride: Boolean(l3Override),
      reservedPoolLocked: Boolean(l3Primary && classifyAccountTier(l3Primary) === 'reasoning'),
      reservedPct: RESERVED_REASONING_FLOOR_PCT,
      distinctFromLayer4: false,
      statusNote: l3Primary ? `Shared plan & types · ${RESERVED_REASONING_FLOOR_PCT}% reserve` : 'No planner connected',
    },
    4: {
      layerId: 4,
      primaryAccount: l4Primary,
      assignedAccounts: l4Assigned,
      backupAccounts: l4Backups,
      isManualOverride: Boolean(l4Override),
      reservedPoolLocked: false,
      reservedPct: 0,
      distinctFromLayer4: false,
      statusNote:
        l4Assigned.length > 0
          ? `${l4Assigned.length} fast lane${l4Assigned.length === 1 ? '' : 's'} ready${
              directorReservedAccountId && !l4Assigned.some((a) => a.id === directorReservedAccountId)
                ? ' · Director slot protected'
                : ''
            }`
          : 'Connect a fast account for parallel builds',
    },
    5: {
      layerId: 5,
      primaryAccount: l5Primary,
      assignedAccounts: l5Primary ? [l5Primary] : [],
      backupAccounts: l5Backups,
      isManualOverride: Boolean(l5Override),
      reservedPoolLocked: Boolean(l5Primary && classifyAccountTier(l5Primary) === 'reasoning'),
      reservedPct: RESERVED_REASONING_FLOOR_PCT,
      distinctFromLayer4: distinctAuditVsBuild,
      statusNote: !l5Primary
        ? 'No checker connected'
        : distinctAuditVsBuild
          ? 'Separate AI provider from Builders'
          : 'Add a 2nd provider for cross-vendor checks',
    },
    6: {
      layerId: 6,
      primaryAccount: null,
      assignedAccounts: [],
      backupAccounts: [],
      isManualOverride: false,
      reservedPoolLocked: false,
      reservedPct: 0,
      distinctFromLayer4: false,
      statusNote: `Auto-switches at ${preSwitchPct}% · Local undo checkpoints`,
    },
  };

  return {
    directorAccount,
    directorReservedAccountId,
    reasoningReservePct: RESERVED_REASONING_FLOOR_PCT,
    slots,
    distinctAuditVsBuild,
  };
}

/**
 * 1-click Auto-Assign helper computing optimal accounts across all 7 layers with zero overrides.
 */
export function autoAssignBestLayerAccounts(
  accounts: ConnectedAccount[],
  preset: SwarmExecutionPreset = 'balanced',
  preSwitchPct: number = DEFAULT_PRE_SWITCH_PCT,
  nowMs: number = Date.now()
): SevenLayerAssignmentMap {
  return computeLayerAssignments({
    accounts,
    preset,
    preSwitchPct,
    nowMs,
    layerOverrides: {},
  });
}

/**
 * Live Layer Self-Repair planner invoked by MasterLayerDirector when a layer hits
 * 429, timeout, 85% limit, or contract validation error.
 * Preserves Shared Blackboard state and avoids colliding with Layer 4 when repairing Layer 5.
 */
export function planLayerSelfRepair(params: {
  layerId: LayerId;
  taskTitle: string;
  failedAccountId: string;
  failedAccountName: string;
  reason: string;
  statusCode?: number;
  accounts: ConnectedAccount[];
  excludedAccountIds?: Set<string>;
  avoidGroups?: Set<string>;
  directorReservedAccountId?: string | null;
  preSwitchPct?: number;
  nowMs?: number;
}): LayerRepairEvent & { replacementAccount: ConnectedAccount | null } {
  const nowMs = params.nowMs ?? Date.now();
  const preSwitchPct = params.preSwitchPct ?? DEFAULT_PRE_SWITCH_PCT;
  const exclude = new Set<string>(params.excludedAccountIds ?? []);
  exclude.add(params.failedAccountId);

  // Protect Layer 1 Director slot during bulk Layer 4 self-repair when other healthy accounts exist
  const purpose =
    params.layerId === 1 || params.layerId === 3
      ? 'architecture'
      : params.layerId === 2
        ? 'scout'
        : params.layerId === 5
          ? 'audit'
          : 'builder';

  let ranked = rankAccountsForLane({
    accounts: params.accounts,
    purpose,
    nowMs,
    preSwitchPct,
    excludeIds: exclude,
    avoidGroups: params.avoidGroups,
    preferSpeed: params.layerId === 4,
  });

  if (params.layerId === 4 && params.directorReservedAccountId) {
    const nonDirector = ranked.filter((c) => c.account.id !== params.directorReservedAccountId);
    if (nonDirector.length > 0) ranked = nonDirector;
  }

  const replacement = ranked[0]?.account ?? null;
  const strategy: LayerRepairEvent['strategy'] = replacement
    ? 'reroute-account'
    : params.layerId === 5 || params.reason.toLowerCase().includes('contract')
      ? 'micro-fix-pass'
      : 'degrade-gracefully';

  return {
    id: `repair-l${params.layerId}-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    layerId: params.layerId,
    taskTitle: params.taskTitle,
    failedAccountName: params.failedAccountName,
    replacementAccountName: replacement?.name ?? null,
    reason: params.reason,
    strategy,
    timestamp: nowMs,
    replacementAccount: replacement,
  };
}

/**
 * Generates plain-language, jargon-free live layer status labels for the Build view.
 */
export function formatActiveLayerStatus(
  layerId: LayerId,
  opts?: { builderLanes?: number; distinctProvider?: boolean }
): string {
  switch (layerId) {
    case 0:
      return 'Layer 0 Protecting & Mapping';
    case 1:
      return 'Layer 1 Planning';
    case 2:
      return 'Layer 2 Gathering Guides';
    case 3:
      return 'Layer 3 Locking Structure';
    case 4: {
      const n = opts?.builderLanes ?? 1;
      return n > 1 ? `Layer 4 Building in ${n} Parallel Lanes` : 'Layer 4 Building';
    }
    case 5:
      return opts?.distinctProvider ? 'Layer 5 Cross-Checking' : 'Layer 5 Quality Checking';
    case 6:
      return 'Layer 6 Delivering Safely';
  }
}

export function listAllLayerDefinitions() {
  return SWARM_LAYERS;
}
