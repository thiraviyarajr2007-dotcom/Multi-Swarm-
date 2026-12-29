import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LAYER_1_RESERVED_PCT,
  RESERVED_REASONING_FLOOR_PCT,
  SWARM_LAYERS,
  getLayerById,
} from '../config/swarmLayers.ts';
import {
  autoAssignBestLayerAccounts,
  classifyPromptComplexity,
  computeLayerAssignments,
  formatActiveLayerStatus,
  partitionFileOwnership,
  planLayerSelfRepair,
} from './layerDirector.ts';
import { ConnectedAccount } from './quotaMath.ts';
import { executeFourWaveSwarm } from './waveOrchestrator.ts';
import { InterfaceContractTask } from './swarmBlackboard.ts';
import { ProviderInvokeResult } from './providerClient.ts';

function makeAccount(
  overrides: Partial<ConnectedAccount> & { id: string; name: string }
): ConnectedAccount {
  return {
    group: 'groq',
    groupLabel: 'Groq',
    model: 'llama-3.3-70b-versatile',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    emailOrHint: '',
    secretRefId: null,
    enabled: true,
    pinned: false,
    status: 'ready',
    lastError: null,
    lastLatencyMs: 320,
    cooldownUntil: null,
    cap5hTokens: 100_000,
    cap8hTokens: 200_000,
    capDailyTokens: 500_000,
    capWeeklyTokens: 2_000_000,
    capDailyRequests: 500,
    usageEvents: [],
    rateLimitHeaders: null,
    createdAt: 1_000_000,
    ...overrides,
  };
}

test('7-Layer Registry defines canonical Layers 0–6 with required contracts', () => {
  assert.equal(SWARM_LAYERS.length, 7);
  assert.deepEqual(
    SWARM_LAYERS.map((l) => l.id),
    [0, 1, 2, 3, 4, 5, 6]
  );

  const l0 = getLayerById(0);
  const l1 = getLayerById(1);
  const l5 = getLayerById(5);
  const l6 = getLayerById(6);

  assert.equal(l0.isLocalOnly, true);
  assert.deepEqual(
    l0.agents.map((a) => a.name),
    ['PrivacyGuardAgent', 'FastRepoMapper']
  );
  assert.equal(l1.alwaysActive, true);
  assert.equal(l1.reservedCapacityPct, LAYER_1_RESERVED_PCT);
  assert.equal(l1.agents[0].name, 'MasterLayerDirector');
  assert.equal(l5.enforceCrossVendorFromLayer, 4);
  assert.equal(l5.reservedCapacityPct, RESERVED_REASONING_FLOOR_PCT);
  assert.equal(l6.isLocalOnly, true);
  assert.equal(l6.alwaysActive, true);
});

test('Layer 1 reserved pool isolation keeps Director slot out of Layer 4 bulk builders', () => {
  const nowMs = Date.now();
  const strongReasoning = makeAccount({
    id: 'acc-director',
    name: 'Claude Reasoning Prime',
    group: 'anthropic',
    groupLabel: 'Anthropic',
    model: 'claude-opus-4-thinking',
    lastLatencyMs: 650,
  });
  const fastGroqA = makeAccount({
    id: 'acc-groq-a',
    name: 'Groq Fast Lane A',
    group: 'groq',
    groupLabel: 'Groq',
    model: 'llama-3.3-70b-versatile',
    lastLatencyMs: 180,
  });
  const fastGroqB = makeAccount({
    id: 'acc-groq-b',
    name: 'Groq Fast Lane B',
    group: 'groq',
    groupLabel: 'Groq',
    model: 'llama-3.3-70b-versatile',
    lastLatencyMs: 210,
  });

  const map = computeLayerAssignments({
    accounts: [strongReasoning, fastGroqA, fastGroqB],
    preset: 'balanced',
    desiredBuilderLanes: 6,
    nowMs,
  });

  assert.equal(map.directorAccount?.id, 'acc-director');
  assert.equal(map.directorReservedAccountId, 'acc-director');
  assert.equal(map.slots[1].reservedPoolLocked, true);
  assert.equal(map.slots[1].reservedPct, 30);
  assert.equal(map.slots[1].distinctFromLayer4, true);
  assert.equal(
    map.slots[4].assignedAccounts.some((a) => a.id === 'acc-director'),
    false,
    'Layer 4 bulk builders must never consume the dedicated Layer 1 Director slot'
  );
  assert.ok(map.slots[4].assignedAccounts.length >= 2);
});

test('Reasoning reserve floor (25%) keeps Layer 4 off reasoning accounts nearing capacity', () => {
  const nowMs = Date.now();
  const director = makeAccount({
    id: 'acc-r1',
    name: 'Director Pro',
    group: 'anthropic',
    groupLabel: 'Anthropic',
    model: 'claude-opus-4-thinking',
    cap5hTokens: 100_000,
    usageEvents: [
      {
        timestamp: nowMs - 10_000,
        inputTokens: 5_000,
        outputTokens: 5_000,
        totalTokens: 10_000,
        requests: 1,
        latencyMs: 500,
        status: 200,
      },
    ],
  });
  const nearReserveReasoning = makeAccount({
    id: 'acc-r2',
    name: 'Secondary Reasoning Near Reserve',
    group: 'openai',
    groupLabel: 'OpenAI',
    model: 'o3-mini-reasoning',
    cap5hTokens: 100_000,
    usageEvents: [
      {
        timestamp: nowMs - 10_000,
        inputTokens: 40_000,
        outputTokens: 40_000,
        totalTokens: 80_000, // 80% used -> inside the 25% reserve floor (ceiling 75%)
        requests: 4,
        latencyMs: 420,
        status: 200,
      },
    ],
  });
  const freshReasoning = makeAccount({
    id: 'acc-r3',
    name: 'Fresh Reasoning Pool',
    group: 'google',
    groupLabel: 'Google',
    model: 'gemini-pro-thinking',
    cap5hTokens: 100_000,
    usageEvents: [
      {
        timestamp: nowMs - 10_000,
        inputTokens: 10_000,
        outputTokens: 10_000,
        totalTokens: 20_000, // 20% used -> plenty of headroom beyond 25% reserve
        requests: 2,
        latencyMs: 390,
        status: 200,
      },
    ],
  });

  const map = computeLayerAssignments({
    accounts: [director, nearReserveReasoning, freshReasoning],
    preset: 'balanced',
    desiredBuilderLanes: 4,
    nowMs,
  });

  assert.equal(map.slots[4].assignedAccounts.some((a) => a.id === 'acc-r2'), false);
  assert.equal(map.slots[4].assignedAccounts.some((a) => a.id === 'acc-r3'), true);
});

test('Forced cross-vendor diversity between Layer 4 Builders and Layer 5 Auditor even in max-free preset', () => {
  const nowMs = Date.now();
  const groqBuilder = makeAccount({
    id: 'acc-groq',
    name: 'Groq Turbo',
    group: 'groq',
    groupLabel: 'Groq',
    model: 'llama-3.3-70b-versatile',
    lastLatencyMs: 140,
  });
  const googleFree = makeAccount({
    id: 'acc-google',
    name: 'Google Free Scout',
    group: 'google',
    groupLabel: 'Google',
    model: 'gemini-flash-latest',
    lastLatencyMs: 280,
  });
  const anthropicAuditor = makeAccount({
    id: 'acc-anthropic',
    name: 'Claude Auditor',
    group: 'anthropic',
    groupLabel: 'Anthropic',
    model: 'claude-sonnet-4-thinking',
    lastLatencyMs: 620,
  });

  const map = autoAssignBestLayerAccounts([groqBuilder, googleFree, anthropicAuditor], 'max-free', 85, nowMs);

  const builderGroups = new Set(map.slots[4].assignedAccounts.map((a) => a.group));
  assert.ok(map.slots[5].primaryAccount !== null);
  assert.equal(map.distinctAuditVsBuild, true);
  assert.equal(map.slots[5].distinctFromLayer4, true);
  assert.equal(builderGroups.has(map.slots[5].primaryAccount!.group), false);
});

test('Zero file-ownership overlap in Layer 4 partitionFileOwnership (normalizes case and slashes)', () => {
  const tasks: InterfaceContractTask[] = [
    {
      id: 't-1',
      title: 'UI Shell',
      ownedFiles: ['./src/App.tsx', 'src/components/Header.tsx'],
      complexity: 'fast',
      description: 'Build shell',
    },
    {
      id: 't-2',
      title: 'State & Fixes',
      ownedFiles: ['src/app.tsx', 'src/store/appStore.ts', 'src\\components\\header.tsx'],
      complexity: 'complex',
      description: 'Connect state',
    },
    {
      id: 't-3',
      title: 'Overlapping Only Task',
      ownedFiles: ['./SRC/APP.TSX'],
      complexity: 'polish',
      description: 'Polish pass',
    },
  ];

  const result = partitionFileOwnership(tasks);
  assert.equal(result.hasZeroCollisions, true);
  assert.equal(result.resolvedCollisions.length, 3);
  assert.deepEqual(result.tasks[0].ownedFiles, ['./src/App.tsx', 'src/components/Header.tsx']);
  assert.deepEqual(result.tasks[1].ownedFiles, ['src/store/appStore.ts']);
  assert.equal(result.tasks[2].ownedFiles.length, 1);
  assert.match(result.tasks[2].ownedFiles[0], /^scope\/t-3\.module\.ts$/);
});

test('Dynamic complexity routing maps Quick Fix, Feature Build, and Full Project accurately', () => {
  const quick = classifyPromptComplexity('fix typo in header label', 'balanced', false, 5);
  assert.equal(quick.profile, 'quick-fix');
  assert.deepEqual(quick.activeLayers, [0, 1, 4, 6]);
  assert.equal(quick.desiredBuilderLanes, 1);
  assert.equal(quick.enableBestOfNRace, false);
  assert.equal(quick.enableParallelAudit, false);

  const feature = classifyPromptComplexity('Add a user preferences panel with dark theme toggles', 'balanced', false, 4);
  assert.equal(feature.profile, 'feature-build');
  assert.deepEqual(feature.activeLayers, [0, 1, 2, 3, 4, 5, 6]);
  assert.ok(feature.desiredBuilderLanes >= 3 && feature.desiredBuilderLanes <= 6);
  assert.equal(feature.enableBestOfNRace, false);
  assert.equal(feature.enableParallelAudit, true);

  const full = classifyPromptComplexity(
    'Build a full-stack multi-tenant SaaS dashboard platform with authentication and database',
    'balanced',
    false,
    8
  );
  assert.equal(full.profile, 'full-project');
  assert.deepEqual(full.activeLayers, [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(full.enableBestOfNRace, true);
  assert.equal(full.enableParallelAudit, true);
  assert.ok(full.desiredBuilderLanes >= 6);
});

test('Live Layer Self-Repair re-routes around 429 while protecting Layer 1 Director slot and cross-vendor diversity', () => {
  const director = makeAccount({
    id: 'acc-dir',
    name: 'Director Model',
    group: 'anthropic',
    groupLabel: 'Anthropic',
    model: 'claude-opus-4-thinking',
  });
  const failedBuilder = makeAccount({
    id: 'acc-b1',
    name: 'Builder One',
    group: 'groq',
    groupLabel: 'Groq',
    model: 'llama-3.3-70b-versatile',
  });
  const backupBuilder = makeAccount({
    id: 'acc-b2',
    name: 'Builder Two',
    group: 'openrouter',
    groupLabel: 'OpenRouter',
    model: 'qwen-coder-fast',
  });

  const l4Repair = planLayerSelfRepair({
    layerId: 4,
    taskTitle: 'Build Toolbar',
    failedAccountId: 'acc-b1',
    failedAccountName: 'Builder One',
    reason: 'HTTP 429 rate limited',
    statusCode: 429,
    accounts: [director, failedBuilder, backupBuilder],
    directorReservedAccountId: 'acc-dir',
  });

  assert.equal(l4Repair.strategy, 'reroute-account');
  assert.equal(l4Repair.replacementAccount?.id, 'acc-b2');
  assert.notEqual(l4Repair.replacementAccount?.id, 'acc-dir');

  const l5Repair = planLayerSelfRepair({
    layerId: 5,
    taskTitle: 'Cross-Provider Audit',
    failedAccountId: 'acc-b2',
    failedAccountName: 'Builder Two',
    reason: 'Timeout',
    accounts: [director, failedBuilder, backupBuilder],
    avoidGroups: new Set(['groq']),
  });

  assert.equal(l5Repair.strategy, 'reroute-account');
  assert.equal(l5Repair.replacementAccount?.group, 'anthropic');
});

test('executeFourWaveSwarm recovers from Layer 4 429, removes file collisions, preserves Blackboard contract, and skips Layer 3/5 on Quick Fix', async () => {
  const director = makeAccount({
    id: 'acc-dir',
    name: 'Director Anthropic',
    group: 'anthropic',
    groupLabel: 'Anthropic',
    model: 'claude-opus-4-thinking',
    lastLatencyMs: 300,
  });
  const builderGroq = makeAccount({
    id: 'acc-groq',
    name: 'Builder Groq',
    group: 'groq',
    groupLabel: 'Groq',
    model: 'llama-3.3-70b-versatile',
    lastLatencyMs: 120,
  });
  const builderOpenRouter = makeAccount({
    id: 'acc-or',
    name: 'Builder OpenRouter',
    group: 'openrouter',
    groupLabel: 'OpenRouter',
    model: 'qwen-coder-fast',
    lastLatencyMs: 160,
  });

  let triggered429 = false;
  const invoker = async (input: {
    account: ConnectedAccount;
    prompt: string;
    systemInstruction?: string;
    jsonSchema?: Record<string, unknown>;
  }): Promise<ProviderInvokeResult> => {
    const sys = input.systemInstruction ?? '';
    if (sys.includes('Chief Architect')) {
      return {
        ok: true,
        accountId: input.account.id,
        accountName: input.account.name,
        model: input.account.model,
        outputText: JSON.stringify({
          summary: 'Modular settings feature',
          sharedTypes: 'export interface SettingsState { theme: "dark"; }',
          coreGoals: ['Keep matte-black design'],
          smartUpgrades: ['Keyboard accessible'],
          tasks: [
            {
              id: 'task-a',
              title: 'Settings UI',
              ownedFiles: ['./src/Settings.tsx', 'src/types.ts'],
              complexity: 'fast',
              description: 'Build settings UI',
            },
            {
              id: 'task-b',
              title: 'Settings Store',
              ownedFiles: ['src/settings.tsx', 'src/store.ts'],
              complexity: 'polish',
              description: 'Wire settings store',
            },
          ],
        }),
        inputTokens: 120,
        outputTokens: 180,
        totalTokens: 300,
        latencyMs: 90,
        status: 200,
        rateLimitSnapshot: null,
        error: undefined,
      };
    }

    if (sys.includes('Independent Auditor')) {
      return {
        ok: true,
        accountId: input.account.id,
        accountName: input.account.name,
        model: input.account.model,
        outputText: JSON.stringify({
          findings: [],
        }),
        inputTokens: 100,
        outputTokens: 40,
        totalTokens: 140,
        latencyMs: 80,
        status: 200,
        rateLimitSnapshot: null,
        error: undefined,
      };
    }

    // Layer 4 builder lane: verify Blackboard Shared Types preserved & trigger one 429 on Groq
    assert.ok(input.prompt.includes('SettingsState'), 'Blackboard sharedTypes must stay intact for builders');
    if (input.account.id === 'acc-groq' && !triggered429) {
      triggered429 = true;
      return {
        ok: false,
        accountId: input.account.id,
        accountName: input.account.name,
        model: input.account.model,
        outputText: '',
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        latencyMs: 25,
        status: 429,
        rateLimitSnapshot: null,
        error: 'Rate limited (429)',
      };
    }

    return {
      ok: true,
      accountId: input.account.id,
      accountName: input.account.name,
      model: input.account.model,
      outputText: `Implemented cleanly by ${input.account.name}`,
      inputTokens: 80,
      outputTokens: 90,
      totalTokens: 170,
      latencyMs: 60,
      status: 200,
      rateLimitSnapshot: null,
      error: undefined,
    };
  };

  const featureResult = await executeFourWaveSwarm({
    sessionId: 'sess-feature',
    prompt: 'Add a preferences panel with keyboard shortcuts and saved state',
    skillContext: '',
    accounts: [director, builderGroq, builderOpenRouter],
    preset: 'balanced',
    multiAiBestAnswer: false,
    invoker,
  });

  assert.equal(featureResult.complexityProfile, 'feature-build');
  assert.equal(featureResult.resolvedFileCollisions, 1);
  assert.equal(featureResult.contract?.sharedTypes, 'export interface SettingsState { theme: "dark"; }');
  assert.ok(featureResult.layerRepairs.length >= 1, 'Expected at least one Layer 4 self-repair event after 429');
  assert.equal(featureResult.layerRepairs[0].layerId, 4);
  assert.equal(featureResult.distinctAuditorProvider, true);
  assert.ok(featureResult.activeLayerTrail.some((s) => s.startsWith('Layer 1')));
  assert.ok(featureResult.activeLayerTrail.some((s) => s.startsWith('Layer 3')));
  assert.ok(featureResult.activeLayerTrail.some((s) => s.startsWith('Layer 4')));
  assert.ok(featureResult.activeLayerTrail.some((s) => s.startsWith('Layer 5')));

  // Quick Fix execution path should omit Layer 3 and Layer 5 from activeLayerTrail
  const quickResult = await executeFourWaveSwarm({
    sessionId: 'sess-quick',
    prompt: 'fix typo in header button label',
    skillContext: '',
    accounts: [director, builderGroq, builderOpenRouter],
    preset: 'balanced',
    multiAiBestAnswer: false,
    invoker: async (input) => ({
      ok: true,
      accountId: input.account.id,
      accountName: input.account.name,
      model: input.account.model,
      outputText: 'Fixed label typo.',
      inputTokens: 40,
      outputTokens: 20,
      totalTokens: 60,
      latencyMs: 30,
      status: 200,
      rateLimitSnapshot: null,
      error: undefined,
    }),
  });

  assert.equal(quickResult.complexityProfile, 'quick-fix');
  assert.deepEqual(quickResult.activeLayers, [0, 1, 4, 6]);
  assert.equal(quickResult.activeLayerTrail.some((s) => s.startsWith('Layer 3')), false);
  assert.equal(quickResult.activeLayerTrail.some((s) => s.startsWith('Layer 5')), false);
  assert.ok(quickResult.activeLayerTrail.includes(formatActiveLayerStatus(1)));
  assert.ok(quickResult.activeLayerTrail.includes(formatActiveLayerStatus(4, { builderLanes: 1 })));
  assert.ok(quickResult.activeLayerTrail.includes(formatActiveLayerStatus(6)));
});

test('Empty state returns zero fake accounts or synthetic assignments', () => {
  const empty = computeLayerAssignments({
    accounts: [],
    preset: 'balanced',
  });

  assert.equal(empty.directorAccount, null);
  assert.equal(empty.directorReservedAccountId, null);
  assert.equal(empty.distinctAuditVsBuild, false);
  for (const layer of SWARM_LAYERS) {
    assert.equal(empty.slots[layer.id].primaryAccount, null);
    assert.equal(empty.slots[layer.id].assignedAccounts.length, 0);
    assert.equal(empty.slots[layer.id].backupAccounts.length, 0);
  }
});
