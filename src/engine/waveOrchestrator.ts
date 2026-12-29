import { ConnectedAccount, RateLimitSnapshot, UsageLogEvent } from './quotaMath';
import {
  FailoverAttempt,
  ProviderInvokeResult,
  invokeRealAccount,
  invokeWithAutoFailover,
} from './providerClient';
import {
  AuditFinding,
  InterfaceContractTask,
  LaneArtifact,
  LockedInterfaceContract,
  ProjectSymbolMap,
  SwarmBlackboard,
  buildCompressedSymbolMap,
} from './swarmBlackboard';
import { DEFAULT_PRE_SWITCH_PCT, rankAccountsForLane } from './predictiveScheduler';
import { RoleOverrides, SwarmExecutionPreset, dispatchSwarmRoles } from './roleDispatcher';
import { SpeculativeRaceResult, runSpeculativeRace } from './speculativeRacer';
import { ExecutionComplexityProfile, LayerId, LayerOverrides } from '../config/swarmLayers';
import {
  LayerRepairEvent,
  classifyPromptComplexity,
  computeLayerAssignments,
  formatActiveLayerStatus,
  partitionFileOwnership,
  planLayerSelfRepair,
} from './layerDirector';

export type WaveNumber = 0 | 1 | 2 | 3;

export interface WaveLaneTelemetry {
  id: string;
  wave: WaveNumber;
  roleLabel: string;
  title: string;
  accountName: string;
  model: string;
  providerGroup: string;
  status: 'waiting' | 'working' | 'switched' | 'done' | 'error';
  latencyMs: number | null;
  totalTokens: number;
  tokensPerSec: number | null;
  switchedFrom?: string;
  outputText: string;
  errorMessage?: string;
}

export interface WaveSummaryTelemetry {
  wave: WaveNumber;
  label: string;
  status: 'waiting' | 'working' | 'done' | 'error';
  elapsedMs: number | null;
  detail: string;
}

export interface FourWaveExecutionResult {
  sessionId: string;
  preset: SwarmExecutionPreset;
  totalWallMs: number;
  summedWorkerMs: number; // Real sum of all parallel worker durations (used for speedup ratio!)
  speedupMultiplier: number; // Real summedWorkerMs / totalWallMs
  totalTokens: number;
  agentCount: number;
  distinctAuditorProvider: boolean;
  contract: LockedInterfaceContract | null;
  raceResult: SpeculativeRaceResult | null;
  waves: WaveSummaryTelemetry[];
  lanes: WaveLaneTelemetry[];
  findings: AuditFinding[];
  rotations: Array<{ id: string; fromName: string; toName: string; reason: string; timestamp: number }>;
  healedCount: number;
  complexityProfile: ExecutionComplexityProfile;
  activeLayers: LayerId[];
  activeLayerTrail: string[];
  layerRepairs: LayerRepairEvent[];
  resolvedFileCollisions: number;
}

export interface WaveProgressEvent {
  waves: WaveSummaryTelemetry[];
  lanes: WaveLaneTelemetry[];
  contract: LockedInterfaceContract | null;
  raceResult: SpeculativeRaceResult | null;
  findings: AuditFinding[];
  rotations: FourWaveExecutionResult['rotations'];
  totalWallMsSoFar: number;
  summedWorkerMsSoFar: number;
  complexityProfile: ExecutionComplexityProfile;
  activeLayerId: LayerId;
  activeLayerTrail: string[];
  layerRepairs: LayerRepairEvent[];
  resolvedFileCollisions: number;
}

const CONTRACT_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    sharedTypes: { type: 'string' },
    coreGoals: { type: 'array', items: { type: 'string' } },
    smartUpgrades: { type: 'array', items: { type: 'string' } },
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          ownedFiles: { type: 'array', items: { type: 'string' } },
          complexity: { type: 'string' },
          description: { type: 'string' },
        },
        required: ['id', 'title', 'description'],
      },
    },
  },
  required: ['summary', 'coreGoals', 'smartUpgrades', 'tasks'],
};

const AUDIT_SCHEMA = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string' },
          summary: { type: 'string' },
          targetFile: { type: 'string' },
          suggestedFix: { type: 'string' },
        },
        required: ['severity', 'summary'],
      },
    },
  },
  required: ['findings'],
};

function parseContractFromOutput(
  rawText: string,
  accountName: string,
  model: string,
  maxTasks: number
): LockedInterfaceContract | null {
  const clean = rawText.trim();
  if (!clean) return null;
  const candidate = clean.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim() ?? clean;
  try {
    const parsed = JSON.parse(candidate) as {
      summary?: string;
      sharedTypes?: string;
      coreGoals?: string[];
      smartUpgrades?: string[];
      tasks?: Array<{
        id?: string;
        title?: string;
        ownedFiles?: string[];
        complexity?: string;
        description?: string;
      }>;
    };
    const tasks: InterfaceContractTask[] = (parsed.tasks ?? [])
      .filter((t) => typeof t.title === 'string' && typeof t.description === 'string')
      .slice(0, maxTasks)
      .map((t, idx) => ({
        id: typeof t.id === 'string' && t.id.trim() ? t.id.trim() : `task-${idx + 1}`,
        title: t.title!.trim(),
        ownedFiles: Array.isArray(t.ownedFiles)
          ? t.ownedFiles.filter((f): f is string => typeof f === 'string').slice(0, 6)
          : [],
        complexity:
          t.complexity === 'complex' || t.complexity === 'polish' ? t.complexity : 'fast',
        description: t.description!.trim(),
      }));

    if (!parsed.summary && tasks.length === 0) return null;
    return {
      lockedAt: Date.now(),
      architectAccountName: accountName,
      architectModel: model,
      summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : 'Shared execution contract',
      sharedTypes: typeof parsed.sharedTypes === 'string' ? parsed.sharedTypes.trim() : '',
      coreGoals: Array.isArray(parsed.coreGoals)
        ? parsed.coreGoals.filter((g): g is string => typeof g === 'string').slice(0, 4)
        : [],
      smartUpgrades: Array.isArray(parsed.smartUpgrades)
        ? parsed.smartUpgrades.filter((g): g is string => typeof g === 'string').slice(0, 4)
        : [],
      tasks,
    };
  } catch {
    return null;
  }
}

function parseAuditFindings(rawText: string): AuditFinding[] {
  const clean = rawText.trim();
  if (!clean) return [];
  const candidate = clean.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim() ?? clean;
  try {
    const parsed = JSON.parse(candidate) as {
      findings?: Array<{
        severity?: string;
        summary?: string;
        targetFile?: string;
        suggestedFix?: string;
      }>;
    };
    return (parsed.findings ?? [])
      .filter((f) => typeof f.summary === 'string' && f.summary.trim().length > 0)
      .slice(0, 8)
      .map((f, idx) => ({
        id: `find-${idx + 1}`,
        severity:
          f.severity === 'critical' || f.severity === 'warning' ? f.severity : 'note',
        summary: f.summary!.trim(),
        targetFile: typeof f.targetFile === 'string' ? f.targetFile.trim() : undefined,
        suggestedFix: typeof f.suggestedFix === 'string' ? f.suggestedFix.trim() : undefined,
      }));
  } catch {
    return [];
  }
}

/**
 * 4-Wave Contract-First Parallel Orchestrator.
 * Executes real API calls via injected/default invoker with zero fake responses.
 */
export async function executeFourWaveSwarm(params: {
  sessionId: string;
  prompt: string;
  skillContext: string;
  accounts: ConnectedAccount[];
  preset: SwarmExecutionPreset;
  multiAiBestAnswer: boolean;
  preSwitchPct?: number;
  roleOverrides?: RoleOverrides;
  layerOverrides?: LayerOverrides;
  symbolMap?: ProjectSymbolMap | null;
  scoutRunner?: () => Promise<string | null>;
  invoker?: typeof invokeRealAccount;
  onUsageEvent?: (
    accountId: string,
    event: UsageLogEvent,
    rl: RateLimitSnapshot | null,
    errorMsg: string | null,
    isRateLimited: boolean
  ) => void;
  onProgress?: (ev: WaveProgressEvent) => void;
  signal?: AbortSignal;
}): Promise<FourWaveExecutionResult> {
  const tAllStart = performance.now();
  const preSwitchPct = params.preSwitchPct ?? DEFAULT_PRE_SWITCH_PCT;
  const invoke = params.invoker ?? invokeRealAccount;
  const blackboard = new SwarmBlackboard(params.sessionId, params.prompt, params.skillContext);
  const enabledCount = params.accounts.filter((a) => a.enabled).length;

  // Dynamic 7-Layer classification & optimal graph selection
  const layerPlan = classifyPromptComplexity(
    params.prompt,
    params.preset,
    params.multiAiBestAnswer,
    enabledCount
  );
  const activeLayerSet = new Set<LayerId>(layerPlan.activeLayers);
  const maxBuilderLanes =
    params.preset === 'max-speed'
      ? Math.min(6, Math.max(1, layerPlan.desiredBuilderLanes))
      : Math.min(15, Math.max(layerPlan.desiredBuilderLanes, enabledCount > 4 ? enabledCount : layerPlan.desiredBuilderLanes));

  const waves: WaveSummaryTelemetry[] = [
    { wave: 0, label: 'Prep & Web Research', status: 'waiting', elapsedMs: null, detail: 'Waiting' },
    { wave: 1, label: 'Shared Plan & Contract', status: 'waiting', elapsedMs: null, detail: 'Waiting' },
    { wave: 2, label: 'Parallel Build Lanes', status: 'waiting', elapsedMs: null, detail: 'Waiting' },
    { wave: 3, label: '2nd-AI Check & Polish', status: 'waiting', elapsedMs: null, detail: 'Waiting' },
  ];
  const lanes: WaveLaneTelemetry[] = [];
  const rotations: FourWaveExecutionResult['rotations'] = [];
  const layerRepairs: LayerRepairEvent[] = [];
  const activeLayerTrail: string[] = [];
  let activeLayerId: LayerId = 0;
  let resolvedFileCollisions = 0;
  let raceResult: SpeculativeRaceResult | null = null;
  let findings: AuditFinding[] = [];
  let totalTokens = 0;
  let summedWorkerMs = 0;
  let healedCount = 0;

  const markLayerActive = (layerId: LayerId, opts?: { builderLanes?: number; distinctProvider?: boolean }) => {
    activeLayerId = layerId;
    const label = formatActiveLayerStatus(layerId, opts);
    if (!activeLayerTrail.includes(label)) {
      activeLayerTrail.push(label);
    }
  };

  const emit = () => {
    params.onProgress?.({
      waves: waves.map((w) => ({ ...w })),
      lanes: lanes.map((l) => ({ ...l })),
      contract: blackboard.snapshot().contract,
      raceResult,
      findings: [...findings],
      rotations: [...rotations],
      totalWallMsSoFar: Math.round(performance.now() - tAllStart),
      summedWorkerMsSoFar: Math.round(summedWorkerMs),
      complexityProfile: layerPlan.profile,
      activeLayerId,
      activeLayerTrail: [...activeLayerTrail],
      layerRepairs: [...layerRepairs],
      resolvedFileCollisions,
    });
  };

  const trackAttemptFailures = (attempts: FailoverAttempt[]) => {
    for (const att of attempts) {
      params.onUsageEvent?.(
        att.accountId,
        {
          timestamp: Date.now(),
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          requests: 1,
          latencyMs: 0,
          status: att.status,
        },
        null,
        att.reason,
        att.status === 429
      );
    }
  };

  const trackSuccess = (res: ProviderInvokeResult) => {
    totalTokens += res.totalTokens;
    summedWorkerMs += res.latencyMs;
    params.onUsageEvent?.(
      res.accountId,
      {
        timestamp: Date.now(),
        inputTokens: res.inputTokens,
        outputTokens: res.outputTokens,
        totalTokens: res.totalTokens,
        requests: 1,
        latencyMs: res.latencyMs,
        status: res.status,
      },
      res.rateLimitSnapshot,
      null,
      false
    );
  };

  // =========================================================
  // WAVE 0 — Layer 0 (Local Privacy & Map) + Layer 2 (Skill Scout)
  // =========================================================
  const tW0 = performance.now();
  markLayerActive(0);
  waves[0] = { ...waves[0], status: 'working', detail: 'Mapping project & checking guides…' };
  emit();

  const shouldRunScout = activeLayerSet.has(2) && Boolean(params.scoutRunner);
  if (shouldRunScout) {
    markLayerActive(2);
  }

  const [symbolRes, scoutRes] = await Promise.allSettled([
    Promise.resolve(params.symbolMap ?? buildCompressedSymbolMap([])),
    shouldRunScout && params.scoutRunner ? params.scoutRunner() : Promise.resolve(null),
  ]);

  if (symbolRes.status === 'fulfilled') {
    blackboard.setSymbolMap(symbolRes.value);
  }
  if (scoutRes.status === 'fulfilled' && scoutRes.value) {
    const merged = [params.skillContext, scoutRes.value].filter(Boolean).join('\n\n');
    blackboard.setSkillContext(merged);
  }

  waves[0] = {
    ...waves[0],
    status: 'done',
    elapsedMs: Math.round(performance.now() - tW0),
    detail:
      scoutRes.status === 'fulfilled' && scoutRes.value
        ? 'Project mapped + fresh web guide attached'
        : activeLayerSet.has(2)
          ? 'Ready with attached guides'
          : 'Quick local intake complete',
  };

  // Layer 1 Director & dynamic 7-layer account reservation (protects Director slot & 25% reserve)
  markLayerActive(1);
  const layerMap = computeLayerAssignments({
    accounts: params.accounts,
    preset: params.preset,
    desiredBuilderLanes: maxBuilderLanes,
    layerOverrides: params.layerOverrides,
    preSwitchPct,
  });

  // Dynamic role assignment from live healthy accounts (85% pre-switch enforced)
  const roles = dispatchSwarmRoles({
    accounts: params.accounts,
    preset: params.preset,
    desiredBuilderLanes: maxBuilderLanes,
    roleOverrides: params.roleOverrides,
    preSwitchPct,
  });
  emit();

  // =========================================================
  // WAVE 1 — Layer 3 Contract Lock (+ Best-of-N Race)
  // =========================================================
  const tW1 = performance.now();
  let lockedContract: LockedInterfaceContract | null = null;

  const archLane: WaveLaneTelemetry = {
    id: `${params.sessionId}-w1-arch`,
    wave: 1,
    roleLabel: 'Chief Architect',
    title: 'Shared Plan & Interface Contract',
    accountName: layerMap.slots[3].primaryAccount?.name ?? roles.architect?.name ?? 'Unavailable',
    model: layerMap.slots[3].primaryAccount?.model ?? roles.architect?.model ?? '—',
    providerGroup: layerMap.slots[3].primaryAccount?.group ?? roles.architect?.group ?? 'none',
    status: 'working',
    latencyMs: null,
    totalTokens: 0,
    tokensPerSec: null,
    outputText: '',
  };

  const archPrompt = `${blackboard.buildWorkerContext()}\n\nBreak this request into a clean shared contract with JSON keys: summary, sharedTypes (TypeScript interfaces), coreGoals (1-3 strings), smartUpgrades (2-3 strings), and tasks (2 to ${maxBuilderLanes} independent parallel tasks with id, title, ownedFiles, complexity "fast"|"complex"|"polish", description). Keep explanations plain and jargon-free.`;
  const archSys =
    'You are the Chief Architect. Elevate the user request 2-3 levels above baseline with clean architecture, responsive polish, error/loading states, and zero conflicting file ownership. Return valid JSON matching the requested schema.';

  if (!activeLayerSet.has(3)) {
    waves[1] = {
      ...waves[1],
      status: 'done',
      elapsedMs: 0,
      detail: 'Quick Fix path — skipped full contract lock',
    };
  } else {
    markLayerActive(3);
    waves[1] = {
      ...waves[1],
      status: 'working',
      detail:
        params.multiAiBestAnswer && roles.racerPool.length >= 2
          ? `Racing ${roles.racerPool.length} models for best plan…`
          : 'Designing shared plan & types…',
    };
    lanes.push(archLane);
    emit();
  }

  if (!activeLayerSet.has(3)) {
    // Intentionally skipped on Quick Fix graph [0, 1, 4, 6]
  } else if (params.multiAiBestAnswer && roles.racerPool.length >= 2) {
    raceResult = await runSpeculativeRace({
      racers: roles.racerPool,
      prompt: archPrompt,
      systemInstruction: archSys,
      jsonSchema: CONTRACT_SCHEMA,
      invoker: invoke,
      signal: params.signal,
    });
    if (raceResult.winner) {
      totalTokens += raceResult.winner.totalTokens;
      summedWorkerMs += raceResult.summedLatencyMs;
      lockedContract = parseContractFromOutput(
        raceResult.winner.outputText,
        raceResult.winner.accountName,
        raceResult.winner.model,
        maxBuilderLanes
      );
      archLane.accountName = raceResult.winner.accountName;
      archLane.model = raceResult.winner.model;
      archLane.providerGroup = raceResult.winner.providerGroup;
      archLane.latencyMs = raceResult.totalWallMs;
      archLane.totalTokens = raceResult.winner.totalTokens;
      archLane.outputText = raceResult.winner.outputText;
      archLane.status = 'done';
    } else {
      archLane.status = 'error';
      archLane.errorMessage = 'All racing models failed to respond.';
    }
  } else {
    const failover = await invokeWithAutoFailover({
      accounts: params.accounts,
      prompt: archPrompt,
      systemInstruction: archSys,
      jsonSchema: CONTRACT_SCHEMA,
      preferredGroup: roles.architect?.group,
      autoSwitchThresholdPct: preSwitchPct,
      invoker: invoke,
      signal: params.signal,
    });
    trackAttemptFailures(failover.attempts);
    const res = failover.result;
    if (res && res.ok) {
      trackSuccess(res);
      lockedContract = parseContractFromOutput(
        res.outputText,
        res.accountName,
        res.model,
        maxBuilderLanes
      );
      archLane.accountName = res.accountName;
      archLane.model = res.model;
      archLane.latencyMs = res.latencyMs;
      archLane.totalTokens = res.totalTokens;
      archLane.tokensPerSec = res.outputTokens > 0 && res.latencyMs > 0
        ? Math.round((res.outputTokens / res.latencyMs) * 10000) / 10
        : null;
      archLane.switchedFrom = failover.switchedFrom;
      archLane.status = failover.switchedFrom ? 'switched' : 'done';
      archLane.outputText = res.outputText;
      if (failover.switchedFrom) {
        rotations.push({
          id: `rot-w1-${Date.now()}`,
          fromName: failover.switchedFrom,
          toName: res.accountName,
          reason: 'Kept full context across switch',
          timestamp: Date.now(),
        });
      }
    } else {
      archLane.status = 'error';
      archLane.errorMessage = res?.error ?? 'Could not reach any connected architect account.';
    }
  }

  if (lockedContract) {
    blackboard.lockContract(lockedContract);
  }

  if (activeLayerSet.has(3)) {
    waves[1] = {
      ...waves[1],
      status: lockedContract ? 'done' : archLane.status === 'error' ? 'error' : 'done',
      elapsedMs: Math.round(performance.now() - tW1),
      detail: lockedContract
        ? raceResult?.winner
          ? `Best answer picked from ${raceResult.runnersUp.length + 1} models · ${lockedContract.tasks.length} parallel tasks`
          : `Locked contract with ${lockedContract.tasks.length} parallel tasks`
        : 'Contract unavailable — falling back to direct parallel lanes',
    };
  }
  emit();

  // =========================================================
  // WAVE 2 — Layer 4 Parallel Build Swarm (Zero File-Collision Enforced)
  // =========================================================
  const tW2 = performance.now();
  const rawBuildTasks: InterfaceContractTask[] =
    lockedContract && lockedContract.tasks.length > 0
      ? lockedContract.tasks
      : !activeLayerSet.has(3)
        ? [
            {
              id: 'lane-quick-fix',
              title: 'Focused Quick Fix',
              ownedFiles: [],
              complexity: 'fast',
              description: 'Apply the requested focused fix cleanly with minimal changes.',
            },
          ]
        : [
            {
              id: 'lane-core',
              title: 'Core Implementation',
              ownedFiles: [],
              complexity: 'fast',
              description: 'Build the main clean, modular solution for the user request.',
            },
            {
              id: 'lane-polish',
              title: 'Design & Edge-Case Polish',
              ownedFiles: [],
              complexity: 'polish',
              description: 'Ensure responsive layout, calm animations, loading/empty/error states, and accessibility.',
            },
          ];

  const partitioned = partitionFileOwnership(rawBuildTasks);
  const buildTasks = partitioned.tasks;
  resolvedFileCollisions = partitioned.resolvedCollisions.length;
  markLayerActive(4, { builderLanes: buildTasks.length });

  waves[2] = {
    ...waves[2],
    status: 'working',
    detail: `Running ${buildTasks.length} parallel lane${buildTasks.length === 1 ? '' : 's'}${
      resolvedFileCollisions > 0 ? ` · prevented ${resolvedFileCollisions} file overlap${resolvedFileCollisions === 1 ? '' : 's'}` : ''
    }…`,
  };

  const builderCandidates =
    layerMap.slots[4].assignedAccounts.length > 0 ? layerMap.slots[4].assignedAccounts : roles.builders;
  const assignedBuilders = buildTasks.map(
    (_, idx) => builderCandidates[idx % Math.max(1, builderCandidates.length)] ?? roles.architect
  );

  const w2Lanes: WaveLaneTelemetry[] = buildTasks.map((task, idx) => ({
    id: `${params.sessionId}-w2-${task.id}`,
    wave: 2,
    roleLabel: task.complexity === 'polish' ? 'Design & Motion Polisher' : 'Parallel Builder',
    title: task.title,
    accountName: assignedBuilders[idx]?.name ?? 'Assigning…',
    model: assignedBuilders[idx]?.model ?? '—',
    providerGroup: assignedBuilders[idx]?.group ?? 'none',
    status: 'working',
    latencyMs: null,
    totalTokens: 0,
    tokensPerSec: null,
    outputText: '',
  }));
  lanes.push(...w2Lanes);
  emit();

  const builderGroupsUsed = new Set<string>();

  await Promise.allSettled(
    buildTasks.map(async (task, idx) => {
      const targetLane = w2Lanes[idx];
      const preferred = assignedBuilders[idx];
      const taskPrompt = blackboard.buildWorkerContext(task);
      const taskSys =
        task.complexity === 'polish'
          ? 'You are the Design & Motion Polisher. Focus strictly on clean layout, high-contrast colors, calm low-cost CSS animations, mobile reflow, and empty/loading/error states. Return code inside fenced blocks labeled with the file path (e.g. ```tsx:src/Component.tsx).'
          : 'You are a Parallel Builder. Implement only your assigned owned files adhering strictly to the Shared Types contract. Return complete code inside fenced blocks labeled with the file path (e.g. ```tsx:src/Component.tsx). Keep code modular, clean, and minimal.';

      const failover = await invokeWithAutoFailover({
        accounts: params.accounts,
        prompt: taskPrompt,
        systemInstruction: taskSys,
        preferredGroup: preferred?.group,
        autoSwitchThresholdPct: preSwitchPct,
        invoker: invoke,
        signal: params.signal,
      });
      trackAttemptFailures(failover.attempts);

      const res = failover.result;
      if (res && res.ok) {
        trackSuccess(res);
        const matchedAcc = params.accounts.find((a) => a.id === res.accountId);
        if (matchedAcc) builderGroupsUsed.add(matchedAcc.group);
        const tps =
          res.outputTokens > 0 && res.latencyMs > 0
            ? Math.round((res.outputTokens / res.latencyMs) * 10000) / 10
            : null;
        const artifact: LaneArtifact = {
          taskId: task.id,
          title: task.title,
          ownedFiles: task.ownedFiles,
          providerGroup: matchedAcc?.group ?? targetLane.providerGroup,
          accountId: res.accountId,
          accountName: res.accountName,
          model: res.model,
          outputText: res.outputText,
          latencyMs: res.latencyMs,
          totalTokens: res.totalTokens,
          tokensPerSec: tps ?? 0,
          switchedFrom: failover.switchedFrom,
          timestamp: Date.now(),
        };
        blackboard.putArtifact(artifact);
        targetLane.accountName = res.accountName;
        targetLane.model = res.model;
        targetLane.latencyMs = res.latencyMs;
        targetLane.totalTokens = res.totalTokens;
        targetLane.tokensPerSec = tps;
        targetLane.switchedFrom = failover.switchedFrom;
        targetLane.status = failover.switchedFrom ? 'switched' : 'done';
        targetLane.outputText = res.outputText;
        if (failover.switchedFrom) {
          const repair = planLayerSelfRepair({
            layerId: 4,
            taskTitle: task.title,
            failedAccountId: failover.attempts[0]?.accountId ?? preferred?.id ?? 'unknown',
            failedAccountName: failover.switchedFrom,
            reason: failover.attempts[0]?.reason ?? `Recovered ${task.title}`,
            statusCode: failover.attempts[0]?.status,
            accounts: params.accounts,
            directorReservedAccountId: layerMap.directorReservedAccountId,
            preSwitchPct,
          });
          layerRepairs.push({
            ...repair,
            replacementAccountName: res.accountName,
            strategy: 'reroute-account',
          });
          rotations.push({
            id: `rot-w2-${task.id}-${Date.now()}`,
            fromName: failover.switchedFrom,
            toName: res.accountName,
            reason: `Recovered ${task.title} without losing contract`,
            timestamp: Date.now(),
          });
        }
      } else {
        targetLane.status = 'error';
        targetLane.errorMessage = res?.error ?? `Lane "${task.title}" failed to reach a healthy provider.`;
      }
      emit();
    })
  );

  const w2Succeeded = w2Lanes.filter((l) => l.status === 'done' || l.status === 'switched').length;
  waves[2] = {
    ...waves[2],
    status: w2Succeeded > 0 ? 'done' : 'error',
    elapsedMs: Math.round(performance.now() - tW2),
    detail: `${w2Succeeded}/${w2Lanes.length} lanes completed concurrently`,
  };
  emit();

  // =========================================================
  // WAVE 3 — Layer 5 Independent Cross-Provider Audit + Parallel Verification
  // =========================================================
  const tW3 = performance.now();
  let distinctAuditorProvider = false;

  if (!activeLayerSet.has(5)) {
    waves[3] = {
      ...waves[3],
      status: 'done',
      elapsedMs: 0,
      detail: 'Quick Fix path — skipped full cross-provider audit',
    };
  } else {
  const auditCandidates = rankAccountsForLane({
    accounts: params.accounts,
    purpose: 'audit',
    preSwitchPct,
    avoidGroups: builderGroupsUsed,
  });
  const reDispatched = dispatchSwarmRoles({
    accounts: params.accounts,
    preset: params.preset,
    desiredBuilderLanes: 1,
    roleOverrides: params.roleOverrides,
    preSwitchPct,
  });
  const preferredAuditAcc =
    layerMap.slots[5].isManualOverride && layerMap.slots[5].primaryAccount
      ? layerMap.slots[5].primaryAccount
      : auditCandidates[0]?.account ?? reDispatched.auditor;
  const expectDistinctAudit = Boolean(
    preferredAuditAcc && builderGroupsUsed.size > 0 && !builderGroupsUsed.has(preferredAuditAcc.group)
  );
  markLayerActive(5, { distinctProvider: expectDistinctAudit });

  waves[3] = {
    ...waves[3],
    status: 'working',
    detail: '2nd AI reviewing diffs & running checks…',
  };

  const auditLane: WaveLaneTelemetry = {
    id: `${params.sessionId}-w3-audit`,
    wave: 3,
    roleLabel: 'Independent Auditor',
    title: 'Cross-Provider Bug & Safety Check',
    accountName: preferredAuditAcc?.name ?? 'Unavailable',
    model: preferredAuditAcc?.model ?? '—',
    providerGroup: preferredAuditAcc?.group ?? 'none',
    status: 'working',
    latencyMs: null,
    totalTokens: 0,
    tokensPerSec: null,
    outputText: '',
  };
  lanes.push(auditLane);
  emit();

  const auditFailover = await invokeWithAutoFailover({
    accounts: params.accounts,
    prompt: `${blackboard.buildAuditBundle()}\n\nReturn JSON {"findings":[{severity:"critical"|"warning"|"note", summary, targetFile, suggestedFix}]}. Keep findings honest and concise.`,
    systemInstruction:
      'You are the Independent Auditor reviewing outputs written by other AI models. Catch mismatched types, broken imports, missing error handling, and security flaws. Be concise and direct.',
    jsonSchema: AUDIT_SCHEMA,
    preferredGroup: preferredAuditAcc?.group,
    autoSwitchThresholdPct: preSwitchPct,
    invoker: invoke,
    signal: params.signal,
  });
  trackAttemptFailures(auditFailover.attempts);

  if (auditFailover.result && auditFailover.result.ok) {
    trackSuccess(auditFailover.result);
    const audAcc = params.accounts.find((a) => a.id === auditFailover.result!.accountId);
    distinctAuditorProvider = Boolean(audAcc && builderGroupsUsed.size > 0 && !builderGroupsUsed.has(audAcc.group));
    findings = parseAuditFindings(auditFailover.result.outputText);
    blackboard.setFindings(findings);
    auditLane.accountName = auditFailover.result.accountName;
    auditLane.model = auditFailover.result.model;
    auditLane.latencyMs = auditFailover.result.latencyMs;
    auditLane.totalTokens = auditFailover.result.totalTokens;
    auditLane.status = auditFailover.switchedFrom ? 'switched' : 'done';
    auditLane.switchedFrom = auditFailover.switchedFrom;
    auditLane.outputText =
      findings.length === 0
        ? auditFailover.result.outputText
        : findings.map((f) => `[${f.severity}] ${f.summary}`).join('\n');

    // Parallel micro-healers for critical findings (max 2 concurrent)
    const criticals = findings.filter((f) => f.severity === 'critical').slice(0, 2);
    if (criticals.length > 0) {
      await Promise.allSettled(
        criticals.map(async (crit, i) => {
          const healLane: WaveLaneTelemetry = {
            id: `${params.sessionId}-w3-heal-${i}`,
            wave: 3,
            roleLabel: 'Quick Fixer',
            title: `Fix: ${crit.targetFile ?? 'Critical issue'}`,
            accountName: 'Assigning…',
            model: '—',
            providerGroup: 'none',
            status: 'working',
            latencyMs: null,
            totalTokens: 0,
            tokensPerSec: null,
            outputText: '',
          };
          lanes.push(healLane);
          emit();
          const healRes = await invokeWithAutoFailover({
            accounts: params.accounts,
            prompt: `${blackboard.buildWorkerContext()}\n\nFix this critical review finding cleanly:\n${crit.summary}\nSuggested direction: ${crit.suggestedFix ?? 'Patch safely without altering unrelated behavior.'}`,
            systemInstruction: 'Return only the concise corrected code patch and 1-sentence confirmation.',
            autoSwitchThresholdPct: preSwitchPct,
            invoker: invoke,
            signal: params.signal,
          });
          trackAttemptFailures(healRes.attempts);
          if (healRes.result && healRes.result.ok) {
            trackSuccess(healRes.result);
            healedCount += 1;
            healLane.accountName = healRes.result.accountName;
            healLane.model = healRes.result.model;
            healLane.latencyMs = healRes.result.latencyMs;
            healLane.totalTokens = healRes.result.totalTokens;
            healLane.outputText = healRes.result.outputText;
            healLane.status = 'done';
          } else {
            healLane.status = 'error';
            healLane.errorMessage = healRes.result?.error ?? 'Auto-fix could not run.';
          }
          emit();
        })
      );
    }
  } else {
    auditLane.status = 'error';
    auditLane.errorMessage = auditFailover.result?.error ?? '2nd-AI audit unavailable.';
  }

  waves[3] = {
    ...waves[3],
    status: auditLane.status === 'error' ? 'error' : 'done',
    elapsedMs: Math.round(performance.now() - tW3),
    detail:
      auditLane.status === 'error'
        ? 'Could not run 2nd-AI check'
        : `${distinctAuditorProvider ? 'Checked by 2nd AI provider' : 'Checked'} · ${findings.length} finding${findings.length === 1 ? '' : 's'}${healedCount > 0 ? ` · ${healedCount} fixed` : ''}`,
  };
  }

  markLayerActive(6);
  const totalWallMs = Math.round(performance.now() - tAllStart);
  const speedupMultiplier =
    totalWallMs > 0 && summedWorkerMs > 0
      ? Math.max(1, Math.round((summedWorkerMs / totalWallMs) * 10) / 10)
      : 1;

  emit();

  return {
    sessionId: params.sessionId,
    preset: params.preset,
    totalWallMs,
    summedWorkerMs: Math.round(summedWorkerMs),
    speedupMultiplier,
    totalTokens,
    agentCount: lanes.length,
    distinctAuditorProvider,
    contract: blackboard.snapshot().contract,
    raceResult,
    waves,
    lanes,
    findings,
    rotations,
    healedCount,
    complexityProfile: layerPlan.profile,
    activeLayers: layerPlan.activeLayers,
    activeLayerTrail,
    layerRepairs,
    resolvedFileCollisions,
  };
}
