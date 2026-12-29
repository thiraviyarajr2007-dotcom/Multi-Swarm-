import { create } from 'zustand';
import {
  deleteVaultSecret,
  readVaultSecret,
  runVaultCryptoSelfTest,
  storeVaultSecret,
} from '../engine/cryptoVault';
import { verifyProviderAccount } from '../auth/providerVerifier';
import {
  AccountHealthState,
  ConnectedAccount,
  ProviderGroupId,
  RateLimitSnapshot,
  UsageLogEvent,
} from '../engine/quotaMath';
import {
  ScoutedSkill,
  importSkillFromUrl,
  scoutLiveSkillsFromWeb,
} from '../engine/skillScout';
import { FriendlyWorkerRole, SuperPlan } from '../engine/superPlanner';
import { invokeWithAutoFailover } from '../engine/providerClient';
import { runDlpFirewall } from '../engine/securityFirewall';
import { DEFAULT_PRE_SWITCH_PCT } from '../engine/predictiveScheduler';
import {
  RoleOverrides,
  SWARM_PRESET_LABELS,
  SwarmExecutionPreset,
  SwarmRoleId,
} from '../engine/roleDispatcher';
import { AuditFinding, LockedInterfaceContract, ProjectSymbolMap } from '../engine/swarmBlackboard';
import { SpeculativeRaceResult } from '../engine/speculativeRacer';
import {
  WaveLaneTelemetry,
  WaveSummaryTelemetry,
  executeFourWaveSwarm,
} from '../engine/waveOrchestrator';
import {
  ExecutionComplexityProfile,
  LayerId,
  LayerOverrides,
} from '../config/swarmLayers';
import { LayerRepairEvent } from '../engine/layerDirector';
import {
  AttachedProjectFile,
  mergeBuildOutputs,
  sanitizeAttachedFiles,
} from '../engine/outputMerger';
import {
  CreateGatewayKeyInput,
  CreatedGatewayKeyResult,
  GatewayKeyRecord,
  createGatewayKey,
  rotateGatewayKey,
} from '../../gateway/keyManager';

export interface GatewayHealthStatus {
  checked: boolean;
  checking: boolean;
  reachable: boolean;
  mode: string | null;
  connectedAccounts: number | null;
  activeKeys: number | null;
  message: string;
}

const DEFAULT_GATEWAY_ENDPOINT = 'http://127.0.0.1:8787/v1';

let activeBuildAbort: AbortController | null = null;

export type SuperViewId = 'build' | 'accounts' | 'skills' | 'safety';
export type SuperLayoutMode = 'full' | 'sidebar';

export interface SimplePlugin {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  privacyNote: string;
}

export interface SafeActionPrompt {
  id: string;
  title: string;
  detail: string;
  status: 'waiting' | 'allowed' | 'skipped';
}

export interface WorkerProgressCard {
  id: string;
  role: FriendlyWorkerRole;
  accountName: string;
  model: string;
  switchedFrom?: string;
  status: 'waiting' | 'working' | 'switched' | 'done' | 'error';
  latencyMs: number | null;
  totalTokens: number;
  outputText: string;
  errorMessage?: string;
}

export interface RotationNotice {
  id: string;
  fromName: string;
  toName: string;
  reason: string;
  timestamp: number;
}

export interface BuildSession {
  id: string;
  prompt: string;
  startedAt: number;
  completedAt: number | null;
  totalWallMs: number | null;
  summedWorkerMs: number;
  speedupMultiplier: number;
  totalTokens: number;
  preset: SwarmExecutionPreset;
  multiAiBestAnswer: boolean;
  distinctAuditorProvider: boolean;
  phase: 'planning' | 'building' | 'done' | 'error';
  phaseLabel: string;
  plan: SuperPlan | null;
  contract: LockedInterfaceContract | null;
  raceResult: SpeculativeRaceResult | null;
  waves: WaveSummaryTelemetry[];
  lanes: WaveLaneTelemetry[];
  findings: AuditFinding[];
  healedCount: number;
  attachedSkillNames: string[];
  workers: WorkerProgressCard[];
  rotations: RotationNotice[];
  secretsHiddenCount: number;
  errorMessage?: string;
  undone: boolean;
  stopped?: boolean;
  complexityProfile?: ExecutionComplexityProfile;
  activeLayerTrail?: string[];
  layerRepairs?: LayerRepairEvent[];
  resolvedFileCollisions?: number;
}

const STORAGE_PREFIX = 'quantapool.real.v1.';

function loadJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

const pendingSaves = new Map<string, unknown>();
let flushScheduled = false;

function saveJson(key: string, val: unknown): void {
  if (typeof window === 'undefined') return;
  pendingSaves.set(key, val);
  if (flushScheduled) return;
  flushScheduled = true;
  queueMicrotask(() => {
    flushScheduled = false;
    const entries = Array.from(pendingSaves.entries());
    pendingSaves.clear();
    for (const [k, v] of entries) {
      try {
        window.localStorage.setItem(STORAGE_PREFIX + k, JSON.stringify(v));
      } catch {
        // Ignore storage quota errors
      }
    }
  });
}

// Default plugin definitions (strictly policy toggles — no fake data or fake connections)
const DEFAULT_PLUGINS: SimplePlugin[] = [
  {
    id: 'plg-github',
    name: 'GitHub',
    description: 'Allows reading repository metadata when connected inside the IDE.',
    enabled: false,
    privacyNote: 'Cannot read your passwords or keys',
  },
  {
    id: 'plg-database',
    name: 'Database Helper',
    description: 'Read-only schema inspection when configured in your workspace.',
    enabled: false,
    privacyNote: 'Read-only unless you approve a change',
  },
  {
    id: 'plg-figma',
    name: 'Figma Designs',
    description: 'Read spacing and color tokens when linked via workspace settings.',
    enabled: false,
    privacyNote: 'Cannot read your passwords or keys',
  },
  {
    id: 'plg-preview',
    name: 'Browser Preview',
    description: 'Inspects rendered pages across laptop and phone widths.',
    enabled: true,
    privacyNote: 'Runs safely inside your preview window',
  },
];

export interface HealthCheckItem {
  id: string;
  label: string;
  ok: boolean;
  durationMs: number;
  detail: string;
}

interface PersistedSettings {
  privacyShield: boolean;
  askBeforeCommands: boolean;
  autoSwitchThresholdPct: number;
  hyperSpeedMode: boolean;
  autoScoutWeb: boolean;
  swarmPreset: SwarmExecutionPreset;
  multiAiBestAnswer: boolean;
  googleOAuthClientId: string;
  roleOverrides: RoleOverrides;
  layerOverrides: LayerOverrides;
  gatewayEndpoint: string;
}

interface SuperAgentState {
  accounts: ConnectedAccount[];
  skills: ScoutedSkill[];
  plugins: SimplePlugin[];
  sessions: BuildSession[];
  activeSessionId: string | null;
  pendingActions: SafeActionPrompt[];
  activeView: SuperViewId;
  layoutMode: SuperLayoutMode;
  privacyShield: boolean;
  askBeforeCommands: boolean;
  autoSwitchThresholdPct: number;
  hyperSpeedMode: boolean;
  autoScoutWeb: boolean;
  swarmPreset: SwarmExecutionPreset;
  multiAiBestAnswer: boolean;
  googleOAuthClientId: string;
  roleOverrides: RoleOverrides;
  layerOverrides: LayerOverrides;
  serverGeminiConfigured: boolean | null;
  serverGoogleClientIdConfigured: boolean;
  appUrl: string | null;
  serverHealthChecked: boolean;
  onboardingOpen: boolean;
  onboardingProviderGroup: ProviderGroupId | null;
  isScouting: boolean;
  toast: string | null;
  nowMs: number;
  attachedFiles: AttachedProjectFile[];
  attachedSymbolMap: ProjectSymbolMap | null;
  attachedSecretsHidden: number;
  attachedSkippedCount: number;
  attachedContextSnippet: string;
  retryingLaneId: string | null;
  gatewayKeys: GatewayKeyRecord[];
  gatewayEndpoint: string;
  gatewayStatus: GatewayHealthStatus;

  setNowMs: (ms: number) => void;
  setActiveView: (v: SuperViewId) => void;
  setLayoutMode: (m: SuperLayoutMode) => void;
  setActiveSessionId: (id: string) => void;
  setOnboardingOpen: (open: boolean) => void;
  openAddModalWithProvider: (group: ProviderGroupId) => void;
  showToast: (msg: string | null) => void;

  setPrivacyShield: (on: boolean) => void;
  setAskBeforeCommands: (on: boolean) => void;
  setAutoSwitchThresholdPct: (pct: number) => void;
  setHyperSpeedMode: (on: boolean) => void;
  setAutoScoutWeb: (on: boolean) => void;
  setSwarmPreset: (preset: SwarmExecutionPreset) => void;
  setMultiAiBestAnswer: (on: boolean) => void;
  setGoogleOAuthClientId: (clientId: string) => void;
  setRoleOverride: (role: SwarmRoleId, accountId: string | null) => void;
  clearRoleOverrides: () => void;
  setLayerOverride: (layerId: LayerId, accountId: string | null) => void;
  autoAssignBestLayers: () => void;

  checkServerHealth: () => Promise<void>;
  connectBuiltInServerGemini: () => void;
  addAccount: (params: {
    name: string;
    group: ProviderGroupId;
    groupLabel: string;
    model: string;
    endpoint: string;
    emailOrHint: string;
    apiKey?: string;
    cap5hTokens?: number;
    capDailyTokens?: number;
    authMode?: ConnectedAccount['authMode'];
    verifiedAt?: number | null;
    lastLatencyMs?: number | null;
    availableModelCount?: number | null;
    rateLimitHeaders?: RateLimitSnapshot | null;
    creditsRemainingUsd?: number | null;
    creditsLimitUsd?: number | null;
    creditsUsageUsd?: number | null;
  }) => Promise<{ ok: boolean; error?: string }>;
  refreshAccountCredits: (id: string) => Promise<{ ok: boolean; error?: string }>;
  removeAccount: (id: string) => void;
  toggleAccountPin: (id: string) => void;
  toggleAccountEnabled: (id: string) => void;
  clearAccountCooldown: (id: string) => void;

  attachProjectFiles: (rawFiles: Array<{ path: string; content: string }>, preSkippedCount?: number) => void;
  removeAttachedFile: (path: string) => void;
  clearAttachedFiles: () => void;

  startRealBuild: (prompt: string, followUpContext?: string) => Promise<void>;
  startFollowUpBuild: (sessionId: string, instruction: string) => Promise<void>;
  stopActiveBuild: () => void;
  retrySessionLane: (sessionId: string, laneId: string) => Promise<void>;
  undoSession: (sessionId: string) => void;
  clearSessions: () => void;

  runLiveSkillScout: (query: string) => Promise<{ ok: boolean; error?: string }>;
  importSkillUrl: (url: string) => Promise<{ ok: boolean; error?: string }>;
  toggleSkillPin: (id: string) => void;
  toggleSkillEnabled: (id: string) => void;
  addCustomSkill: (skill: ScoutedSkill) => void;
  removeCustomSkill: (id: string) => void;
  togglePlugin: (id: string) => void;

  resolveSafeAction: (id: string, decision: 'allowed' | 'skipped') => void;
  createGatewayKeyAction: (input: CreateGatewayKeyInput) => Promise<CreatedGatewayKeyResult>;
  toggleGatewayKeyPause: (id: string) => void;
  rotateGatewayKeyAction: (id: string) => Promise<{ newRecord: GatewayKeyRecord; plaintextKey: string } | null>;
  revokeGatewayKeyAction: (id: string) => void;
  deleteGatewayKeyAction: (id: string) => void;
  setGatewayEndpoint: (endpoint: string) => void;
  checkLocalGatewayHealth: () => Promise<void>;
  clearAllLocalData: () => void;
  runSelfTestDiagnostics: () => Promise<HealthCheckItem[]>;
}

const bootNow = Date.now();
const initialAccounts = loadJson<ConnectedAccount[]>('accounts', []);
const initialSkills = loadJson<ScoutedSkill[]>('skills', []);
const initialPlugins = loadJson<SimplePlugin[]>('plugins', DEFAULT_PLUGINS);
const initialGatewayKeys = loadJson<GatewayKeyRecord[]>('gatewayKeys', []).filter(
  (k) => k && typeof k.keyHash === 'string' && /^[a-f0-9]{64}$/i.test(k.keyHash)
);
const rawInitialSessions = loadJson<Array<Partial<BuildSession> & Pick<BuildSession, 'id' | 'prompt' | 'startedAt'>>>('sessions', []);
const initialSessions: BuildSession[] = rawInitialSessions.map((s) => ({
  id: s.id,
  prompt: s.prompt,
  startedAt: s.startedAt,
  completedAt: s.completedAt ?? null,
  totalWallMs: s.totalWallMs ?? null,
  summedWorkerMs: s.summedWorkerMs ?? 0,
  speedupMultiplier: s.speedupMultiplier ?? 1,
  totalTokens: s.totalTokens ?? 0,
  preset: s.preset ?? 'balanced',
  multiAiBestAnswer: Boolean(s.multiAiBestAnswer),
  distinctAuditorProvider: Boolean(s.distinctAuditorProvider),
  phase: s.phase ?? 'done',
  phaseLabel: s.phaseLabel ?? '',
  plan: s.plan ?? null,
  contract: s.contract ?? null,
  raceResult: s.raceResult ?? null,
  waves: Array.isArray(s.waves) ? s.waves : [],
  lanes: Array.isArray(s.lanes) ? s.lanes : [],
  findings: Array.isArray(s.findings) ? s.findings : [],
  healedCount: s.healedCount ?? 0,
  attachedSkillNames: Array.isArray(s.attachedSkillNames) ? s.attachedSkillNames : [],
  workers: Array.isArray(s.workers) ? s.workers : [],
  rotations: Array.isArray(s.rotations) ? s.rotations : [],
  secretsHiddenCount: s.secretsHiddenCount ?? 0,
  errorMessage: s.errorMessage,
  undone: Boolean(s.undone),
  complexityProfile: s.complexityProfile,
  activeLayerTrail: Array.isArray(s.activeLayerTrail) ? s.activeLayerTrail : [],
  layerRepairs: Array.isArray(s.layerRepairs) ? s.layerRepairs : [],
  resolvedFileCollisions: s.resolvedFileCollisions ?? 0,
}));

const rawSettings = loadJson<Partial<PersistedSettings>>('settings', {});
const initialSettings: PersistedSettings = {
  privacyShield: rawSettings.privacyShield ?? true,
  askBeforeCommands: rawSettings.askBeforeCommands ?? true,
  autoSwitchThresholdPct: rawSettings.autoSwitchThresholdPct ?? DEFAULT_PRE_SWITCH_PCT,
  hyperSpeedMode: rawSettings.hyperSpeedMode ?? true,
  autoScoutWeb: rawSettings.autoScoutWeb ?? false,
  swarmPreset:
    rawSettings.swarmPreset === 'max-free' ||
    rawSettings.swarmPreset === 'max-speed' ||
    rawSettings.swarmPreset === 'quality-race'
      ? rawSettings.swarmPreset
      : 'balanced',
  multiAiBestAnswer: Boolean(rawSettings.multiAiBestAnswer),
  googleOAuthClientId: typeof rawSettings.googleOAuthClientId === 'string' ? rawSettings.googleOAuthClientId : '',
  roleOverrides:
    rawSettings.roleOverrides && typeof rawSettings.roleOverrides === 'object'
      ? rawSettings.roleOverrides
      : {},
  layerOverrides:
    rawSettings.layerOverrides && typeof rawSettings.layerOverrides === 'object'
      ? rawSettings.layerOverrides
      : {},
  gatewayEndpoint:
    typeof rawSettings.gatewayEndpoint === 'string' && rawSettings.gatewayEndpoint.trim()
      ? rawSettings.gatewayEndpoint.trim()
      : DEFAULT_GATEWAY_ENDPOINT,
};

function persistSettings(s: PersistedSettings) {
  saveJson('settings', s);
}

function pickSettings(s: SuperAgentState, patch: Partial<PersistedSettings> = {}): PersistedSettings {
  return {
    privacyShield: patch.privacyShield ?? s.privacyShield,
    askBeforeCommands: patch.askBeforeCommands ?? s.askBeforeCommands,
    autoSwitchThresholdPct: patch.autoSwitchThresholdPct ?? s.autoSwitchThresholdPct,
    hyperSpeedMode: patch.hyperSpeedMode ?? s.hyperSpeedMode,
    autoScoutWeb: patch.autoScoutWeb ?? s.autoScoutWeb,
    swarmPreset: patch.swarmPreset ?? s.swarmPreset,
    multiAiBestAnswer: patch.multiAiBestAnswer ?? s.multiAiBestAnswer,
    googleOAuthClientId: patch.googleOAuthClientId ?? s.googleOAuthClientId,
    roleOverrides: patch.roleOverrides ?? s.roleOverrides,
    layerOverrides: patch.layerOverrides ?? s.layerOverrides,
    gatewayEndpoint: patch.gatewayEndpoint ?? s.gatewayEndpoint,
  };
}

export const useSuperAgentStore = create<SuperAgentState>((set, get) => ({
  accounts: initialAccounts,
  skills: initialSkills,
  plugins: initialPlugins,
  sessions: initialSessions,
  activeSessionId: initialSessions[0]?.id ?? null,
  pendingActions: [],
  activeView: 'build',
  layoutMode: 'full',
  privacyShield: initialSettings.privacyShield,
  askBeforeCommands: initialSettings.askBeforeCommands,
  autoSwitchThresholdPct: initialSettings.autoSwitchThresholdPct,
  hyperSpeedMode: initialSettings.hyperSpeedMode,
  autoScoutWeb: initialSettings.autoScoutWeb,
  swarmPreset: initialSettings.swarmPreset,
  multiAiBestAnswer: initialSettings.multiAiBestAnswer,
  googleOAuthClientId: initialSettings.googleOAuthClientId,
  roleOverrides: initialSettings.roleOverrides,
  layerOverrides: initialSettings.layerOverrides,
  serverGeminiConfigured: null,
  serverGoogleClientIdConfigured: false,
  appUrl: null,
  serverHealthChecked: false,
  onboardingOpen: false,
  onboardingProviderGroup: null,
  isScouting: false,
  toast: null,
  nowMs: bootNow,
  attachedFiles: [],
  attachedSymbolMap: null,
  attachedSecretsHidden: 0,
  attachedSkippedCount: 0,
  attachedContextSnippet: '',
  retryingLaneId: null,
  gatewayKeys: initialGatewayKeys,
  gatewayEndpoint: initialSettings.gatewayEndpoint,
  gatewayStatus: {
    checked: false,
    checking: false,
    reachable: false,
    mode: null,
    connectedAccounts: null,
    activeKeys: null,
    message: 'Not checked yet. Click "Check Local Gateway" to test whether your local server is running.',
  },

  setNowMs: (ms) => set({ nowMs: ms }),
  setActiveView: (v) => set({ activeView: v, layoutMode: 'full' }),
  setLayoutMode: (m) => set({ layoutMode: m }),
  setActiveSessionId: (id) => set({ activeSessionId: id }),
  setOnboardingOpen: (open) => set({ onboardingOpen: open, ...(open ? {} : { onboardingProviderGroup: null }) }),
  openAddModalWithProvider: (group) => set({ onboardingOpen: true, onboardingProviderGroup: group }),
  showToast: (msg) => set({ toast: msg }),

  setPrivacyShield: (on) =>
    set((s) => {
      persistSettings(pickSettings(s, { privacyShield: on }));
      return { privacyShield: on, toast: on ? 'Privacy Shield turned on' : 'Privacy Shield paused' };
    }),
  setAskBeforeCommands: (on) =>
    set((s) => {
      persistSettings(pickSettings(s, { askBeforeCommands: on }));
      return { askBeforeCommands: on };
    }),
  setAutoSwitchThresholdPct: (pct) => {
    const clamped = Math.max(50, Math.min(99, Math.round(pct)));
    set((s) => {
      persistSettings(pickSettings(s, { autoSwitchThresholdPct: clamped }));
      return { autoSwitchThresholdPct: clamped };
    });
  },
  setHyperSpeedMode: (on) =>
    set((s) => {
      const nextPreset: SwarmExecutionPreset = on ? 'balanced' : 'max-speed';
      persistSettings(pickSettings(s, { hyperSpeedMode: on, swarmPreset: nextPreset }));
      return { hyperSpeedMode: on, swarmPreset: nextPreset };
    }),
  setAutoScoutWeb: (on) =>
    set((s) => {
      persistSettings(pickSettings(s, { autoScoutWeb: on }));
      return { autoScoutWeb: on };
    }),
  setSwarmPreset: (preset) =>
    set((s) => {
      const multi = preset === 'quality-race' ? true : s.multiAiBestAnswer;
      persistSettings(
        pickSettings(s, {
          swarmPreset: preset,
          hyperSpeedMode: preset !== 'max-speed',
          multiAiBestAnswer: multi,
        })
      );
      return {
        swarmPreset: preset,
        hyperSpeedMode: preset !== 'max-speed',
        multiAiBestAnswer: multi,
        toast: `Mode: ${SWARM_PRESET_LABELS[preset].label}`,
      };
    }),
  setMultiAiBestAnswer: (on) =>
    set((s) => {
      persistSettings(pickSettings(s, { multiAiBestAnswer: on }));
      return {
        multiAiBestAnswer: on,
        toast: on ? 'Multi-AI Best Answer turned on' : 'Multi-AI Best Answer turned off',
      };
    }),
  setGoogleOAuthClientId: (clientId) =>
    set((s) => {
      const clean = clientId.trim();
      persistSettings(pickSettings(s, { googleOAuthClientId: clean }));
      return {
        googleOAuthClientId: clean,
        toast: clean ? 'Google Sign-In Client ID saved' : 'Google Sign-In Client ID cleared',
      };
    }),
  setRoleOverride: (role, accountId) =>
    set((s) => {
      const next: RoleOverrides = { ...s.roleOverrides };
      if (!accountId) delete next[role];
      else next[role] = accountId;
      persistSettings(pickSettings(s, { roleOverrides: next }));
      return { roleOverrides: next };
    }),
  clearRoleOverrides: () =>
    set((s) => {
      persistSettings(pickSettings(s, { roleOverrides: {} }));
      return { roleOverrides: {}, toast: 'Team roles reset to automatic preset' };
    }),
  setLayerOverride: (layerId, accountId) =>
    set((s) => {
      const next: LayerOverrides = { ...s.layerOverrides };
      if (!accountId) delete next[layerId];
      else next[layerId] = accountId;
      persistSettings(pickSettings(s, { layerOverrides: next }));
      return { layerOverrides: next };
    }),
  autoAssignBestLayers: () =>
    set((s) => {
      persistSettings(pickSettings(s, { layerOverrides: {}, roleOverrides: {} }));
      return {
        layerOverrides: {},
        roleOverrides: {},
        toast: 'Auto-assigned best accounts across all 7 layers',
      };
    }),

  checkServerHealth: async () => {
    try {
      const res = await fetch('/api/health');
      if (!res.ok) {
        set({ serverGeminiConfigured: false, serverHealthChecked: true });
        return;
      }
      const data = (await res.json()) as {
        geminiConfigured?: boolean;
        googleClientIdConfigured?: boolean;
        googleClientId?: string | null;
        appUrl?: string | null;
      };
      set((s) => ({
        serverGeminiConfigured: Boolean(data.geminiConfigured),
        serverGoogleClientIdConfigured: Boolean(data.googleClientIdConfigured),
        googleOAuthClientId: s.googleOAuthClientId || data.googleClientId || '',
        appUrl: data.appUrl || null,
        serverHealthChecked: true,
      }));
    } catch {
      set({ serverGeminiConfigured: false, serverHealthChecked: true });
    }
  },

  connectBuiltInServerGemini: () => {
    const s = get();
    if (s.accounts.some((a) => a.isBuiltInServer)) {
      set({ toast: 'Built-in Google Gemini is already connected' });
      return;
    }
    const now = Date.now();
    const acc: ConnectedAccount = {
      id: `server-gemini-${now.toString(36)}`,
      name: 'Google Gemini (Built-in)',
      group: 'google',
      groupLabel: 'Google Gemini',
      model: 'gemini-helium',
      endpoint: '/api/gemini/generate',
      emailOrHint: 'Server-managed key',
      isBuiltInServer: true,
      secretRefId: null,
      enabled: true,
      pinned: true,
      status: 'ready',
      lastError: null,
      lastLatencyMs: null,
      cooldownUntil: null,
      cap5hTokens: 0,
      cap8hTokens: 0,
      capDailyTokens: 0,
      capWeeklyTokens: 0,
      capDailyRequests: 0,
      usageEvents: [],
      rateLimitHeaders: null,
      createdAt: now,
    };
    const next = [acc, ...s.accounts];
    saveJson('accounts', next);
    set({ accounts: next, toast: 'Connected built-in Google Gemini' });
  },

  addAccount: async (params) => {
    const cleanName = params.name.trim();
    if (!cleanName) return { ok: false, error: 'Give this account a short name.' };
    const now = Date.now();
    const id = `${params.group}-${now.toString(36)}`;
    let secretRefId: string | null = null;

    if (params.apiKey && params.apiKey.trim()) {
      try {
        secretRefId = `sec_${id}`;
        await storeVaultSecret(secretRefId, params.apiKey.trim());
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to save key securely on this device.',
        };
      }
    }

    const acc: ConnectedAccount = {
      id,
      name: cleanName,
      group: params.group,
      groupLabel: params.groupLabel,
      model: params.model.trim() || 'default',
      endpoint: params.endpoint.trim(),
      emailOrHint: params.emailOrHint.trim() || params.groupLabel,
      secretRefId,
      enabled: true,
      pinned: true,
      status: 'ready',
      lastError: null,
      lastLatencyMs: params.lastLatencyMs ?? null,
      cooldownUntil: null,
      cap5hTokens: Math.max(0, Number(params.cap5hTokens ?? 0)),
      cap8hTokens: 0,
      capDailyTokens: Math.max(0, Number(params.capDailyTokens ?? 0)),
      capWeeklyTokens: 0,
      capDailyRequests: 0,
      usageEvents: [],
      rateLimitHeaders: params.rateLimitHeaders ?? null,
      authMode: params.authMode ?? 'api-key',
      creditsRemainingUsd: params.creditsRemainingUsd ?? null,
      creditsLimitUsd: params.creditsLimitUsd ?? null,
      creditsUsageUsd: params.creditsUsageUsd ?? null,
      creditsUpdatedAt: params.creditsRemainingUsd !== undefined && params.creditsRemainingUsd !== null ? now : null,
      verifiedAt: params.verifiedAt ?? null,
      availableModelCount: params.availableModelCount ?? null,
      createdAt: now,
    };

    set((s) => {
      const next = [acc, ...s.accounts];
      saveJson('accounts', next);
      return { accounts: next, toast: `Connected ${cleanName}` };
    });
    return { ok: true };
  },

  refreshAccountCredits: async (id) => {
    const acc = get().accounts.find((a) => a.id === id);
    if (!acc) return { ok: false, error: 'Account not found.' };
    if (acc.isBuiltInServer) {
      await get().checkServerHealth();
      return { ok: true };
    }
    const secret = acc.secretRefId ? await readVaultSecret(acc.secretRefId) : undefined;
    const res = await verifyProviderAccount({
      group: acc.group,
      endpoint: acc.endpoint,
      apiKey: secret ?? undefined,
      allowCustomHttps: acc.group === 'custom',
    });
    const now = Date.now();
    set((s) => {
      const next = s.accounts.map((item) => {
        if (item.id !== id) return item;
        return {
          ...item,
          status: (res.ok ? 'ready' : res.status === 429 ? 'cooling' : 'error') as AccountHealthState,
          lastError: res.ok ? null : res.error || null,
          lastLatencyMs: res.latencyMs > 0 ? res.latencyMs : item.lastLatencyMs,
          rateLimitHeaders: res.rateLimitSnapshot ?? item.rateLimitHeaders,
          verifiedAt: res.ok ? now : item.verifiedAt,
          availableModelCount: res.modelCount ?? item.availableModelCount,
          creditsRemainingUsd: res.creditsRemainingUsd ?? item.creditsRemainingUsd,
          creditsLimitUsd: res.creditsLimitUsd ?? item.creditsLimitUsd,
          creditsUsageUsd: res.creditsUsageUsd ?? item.creditsUsageUsd,
          creditsUpdatedAt: res.creditsRemainingUsd !== null ? now : item.creditsUpdatedAt,
        };
      });
      saveJson('accounts', next);
      return {
        accounts: next,
        toast: res.ok
          ? `Verified ${acc.name} (${res.latencyMs}ms)`
          : res.error || `Check failed for ${acc.name}`,
      };
    });
    return res.ok ? { ok: true } : { ok: false, error: res.error };
  },

  removeAccount: (id) => {
    set((s) => {
      const target = s.accounts.find((a) => a.id === id);
      if (target?.secretRefId) deleteVaultSecret(target.secretRefId);
      const next = s.accounts.filter((a) => a.id !== id);
      saveJson('accounts', next);
      return { accounts: next, toast: target ? `Removed ${target.name}` : 'Account removed' };
    });
  },

  toggleAccountPin: (id) => {
    set((s) => {
      const next = s.accounts.map((a) => (a.id === id ? { ...a, pinned: !a.pinned } : a));
      saveJson('accounts', next);
      return { accounts: next };
    });
  },

  toggleAccountEnabled: (id) => {
    set((s) => {
      const next = s.accounts.map((a) => (a.id === id ? { ...a, enabled: !a.enabled } : a));
      saveJson('accounts', next);
      return { accounts: next };
    });
  },

  clearAccountCooldown: (id) => {
    set((s) => {
      const next = s.accounts.map((a) =>
        a.id === id
          ? { ...a, status: 'ready' as AccountHealthState, cooldownUntil: null, lastError: null }
          : a
      );
      saveJson('accounts', next);
      return { accounts: next, toast: 'Account marked ready again' };
    });
  },

  attachProjectFiles: (rawFiles, preSkippedCount = 0) => {
    if (rawFiles.length === 0) {
      if (preSkippedCount > 0) {
        set({
          toast: `Skipped ${preSkippedCount} ignored or binary file${preSkippedCount === 1 ? '' : 's'} — no supported source files found`,
        });
      }
      return;
    }
    const state = get();
    const mergedRaw = [
      ...state.attachedFiles.map((f) => ({ path: f.path, content: f.content })),
      ...rawFiles,
    ];
    // Deduplicate by normalized path (newest wins)
    const dedupedMap = new Map<string, { path: string; content: string }>();
    for (const item of mergedRaw) {
      dedupedMap.set(item.path.toLowerCase(), item);
    }
    const result = sanitizeAttachedFiles(Array.from(dedupedMap.values()), state.privacyShield);
    const totalSkipped = preSkippedCount + result.skippedCount;
    set({
      attachedFiles: result.files,
      attachedSymbolMap: result.symbolMap,
      attachedSecretsHidden: result.totalSecretsHidden,
      attachedSkippedCount: totalSkipped,
      attachedContextSnippet: result.contextSnippet,
      toast:
        result.files.length > 0
          ? `Mapped ${result.files.length} file${result.files.length === 1 ? '' : 's'}${
              result.totalSecretsHidden > 0 ? ` · hid ${result.totalSecretsHidden} private value${result.totalSecretsHidden === 1 ? '' : 's'}` : ''
            }${totalSkipped > 0 ? ` · skipped ${totalSkipped}` : ''}`
          : 'No supported text files found to map',
    });
  },

  removeAttachedFile: (targetPath) => {
    const state = get();
    const remaining = state.attachedFiles
      .filter((f) => f.path !== targetPath)
      .map((f) => ({ path: f.path, content: f.content }));
    if (remaining.length === 0) {
      set({
        attachedFiles: [],
        attachedSymbolMap: null,
        attachedSecretsHidden: 0,
        attachedSkippedCount: 0,
        attachedContextSnippet: '',
      });
      return;
    }
    const result = sanitizeAttachedFiles(remaining, state.privacyShield);
    set({
      attachedFiles: result.files,
      attachedSymbolMap: result.symbolMap,
      attachedSecretsHidden: result.totalSecretsHidden,
      attachedSkippedCount: result.skippedCount,
      attachedContextSnippet: result.contextSnippet,
    });
  },

  clearAttachedFiles: () =>
    set({
      attachedFiles: [],
      attachedSymbolMap: null,
      attachedSecretsHidden: 0,
      attachedSkippedCount: 0,
      attachedContextSnippet: '',
      toast: 'Cleared attached project files',
    }),

  stopActiveBuild: () => {
    if (activeBuildAbort) {
      activeBuildAbort.abort();
      activeBuildAbort = null;
    }
    const activeId = get().activeSessionId;
    set((s) => {
      const nextSessions = s.sessions.map((sess) => {
        if (sess.id !== activeId) return sess;
        if (sess.phase !== 'planning' && sess.phase !== 'building') return sess;
        const okCount = sess.lanes.filter((l) => l.status === 'done' || l.status === 'switched').length;
        return {
          ...sess,
          stopped: true,
          completedAt: Date.now(),
          phase: okCount > 0 ? ('done' as const) : ('error' as const),
          phaseLabel:
            okCount > 0
              ? `Stopped · kept ${okCount} completed lane${okCount === 1 ? '' : 's'}`
              : 'Stopped before completing',
          lanes: sess.lanes.map((l) =>
            l.status === 'working' || l.status === 'waiting'
              ? { ...l, status: 'error' as const, errorMessage: 'Stopped by user' }
              : l
          ),
          waves: sess.waves.map((w) =>
            w.status === 'working' ? { ...w, status: 'error' as const, detail: 'Stopped by user' } : w
          ),
        };
      });
      saveJson('sessions', nextSessions);
      return { sessions: nextSessions, toast: 'Build stopped' };
    });
  },

  startFollowUpBuild: async (sessionId, instruction) => {
    const clean = instruction.trim();
    if (!clean) return;
    const prev = get().sessions.find((s) => s.id === sessionId);
    if (!prev) {
      await get().startRealBuild(clean);
      return;
    }
    const mergedFiles = mergeBuildOutputs(prev.lanes);
    const contextParts: string[] = [
      `Follow-up to prior build: "${prev.prompt}"`,
    ];
    if (prev.contract?.summary) contextParts.push(`Prior Plan: ${prev.contract.summary}`);
    if (prev.contract?.sharedTypes) contextParts.push(`Locked Shared Types:\n${prev.contract.sharedTypes}`);
    if (mergedFiles.length > 0) {
      contextParts.push(
        `Existing Output Files: ${mergedFiles.map((f) => f.path).join(', ')}`
      );
      const excerpts = mergedFiles
        .slice(0, 4)
        .map((f) => `--- ${f.path} ---\n${f.content.slice(0, 900)}`)
        .join('\n\n');
      contextParts.push(excerpts);
    }
    await get().startRealBuild(clean, contextParts.join('\n\n'));
  },

  retrySessionLane: async (sessionId, laneId) => {
    const state = get();
    const session = state.sessions.find((s) => s.id === sessionId);
    const lane = session?.lanes.find((l) => l.id === laneId);
    if (!session || !lane) return;
    const activeAccounts = state.accounts.filter((a) => a.enabled);
    if (activeAccounts.length === 0) {
      set({ toast: 'Connect an account first to retry this lane' });
      return;
    }

    set((s) => ({
      retryingLaneId: laneId,
      sessions: s.sessions.map((sess) =>
        sess.id !== sessionId
          ? sess
          : {
              ...sess,
              lanes: sess.lanes.map((l) =>
                l.id === laneId ? { ...l, status: 'working' as const, errorMessage: undefined } : l
              ),
            }
      ),
    }));

    const contextParts: string[] = [`Goal: ${session.prompt}`];
    if (session.contract?.summary) contextParts.push(`Shared Contract Summary: ${session.contract.summary}`);
    if (session.contract?.sharedTypes) contextParts.push(`Shared Types:\n${session.contract.sharedTypes}`);
    contextParts.push(`Retry Task: ${lane.title} (${lane.roleLabel})`);
    if (state.attachedContextSnippet) {
      contextParts.push(`Project Files:\n${state.attachedContextSnippet}`);
    }

    const failover = await invokeWithAutoFailover({
      accounts: state.accounts,
      prompt: contextParts.join('\n\n'),
      systemInstruction:
        'You are retrying one isolated parallel lane. Return clean, complete code inside fenced blocks prefixed with the file path (e.g. ```tsx:src/Component.tsx). Keep it concise and consistent with Shared Types.',
      autoSwitchThresholdPct: state.autoSwitchThresholdPct,
    });

    const res = failover.result;
    set((s) => {
      const nextSessions = s.sessions.map((sess) => {
        if (sess.id !== sessionId) return sess;
        const nextLanes = sess.lanes.map((l) => {
          if (l.id !== laneId) return l;
          if (res && res.ok) {
            const tps =
              res.outputTokens > 0 && res.latencyMs > 0
                ? Math.round((res.outputTokens / res.latencyMs) * 10000) / 10
                : null;
            return {
              ...l,
              accountName: res.accountName,
              model: res.model,
              latencyMs: res.latencyMs,
              totalTokens: res.totalTokens,
              tokensPerSec: tps,
              switchedFrom: failover.switchedFrom ?? l.switchedFrom,
              status: (failover.switchedFrom ? 'switched' : 'done') as WaveLaneTelemetry['status'],
              outputText: res.outputText,
              errorMessage: undefined,
            };
          }
          return {
            ...l,
            status: 'error' as const,
            errorMessage: res?.error ?? 'Retry failed — check connected accounts.',
          };
        });
        const okCount = nextLanes.filter((l) => l.status === 'done' || l.status === 'switched').length;
        return {
          ...sess,
          lanes: nextLanes,
          totalTokens: sess.totalTokens + (res?.totalTokens ?? 0),
          phase: okCount > 0 ? ('done' as const) : sess.phase,
          phaseLabel:
            okCount > 0
              ? `Finished · ${okCount}/${nextLanes.length} lanes ready`
              : sess.phaseLabel,
        };
      });
      saveJson('sessions', nextSessions);
      return {
        retryingLaneId: null,
        sessions: nextSessions,
        toast: res && res.ok ? `Retried "${lane.title}" cleanly` : res?.error ?? 'Retry failed',
      };
    });
  },

  startRealBuild: async (rawPrompt, followUpContext) => {
    const prompt = rawPrompt.trim();
    if (!prompt) return;

    const state = get();
    const activeAccounts = state.accounts.filter((a) => a.enabled);
    if (activeAccounts.length === 0) {
      set({
        toast: 'Connect at least one account first to start building',
        activeView: 'accounts',
      });
      return;
    }

    if (activeBuildAbort) {
      activeBuildAbort.abort();
    }
    const controller = new AbortController();
    activeBuildAbort = controller;

    const now = Date.now();
    const scrubbed = runDlpFirewall(prompt, state.privacyShield);
    const activeSkills = state.skills.filter((k) => k.enabled);
    const skillLines = activeSkills.map((k) => `- ${k.name}: ${k.bestPractices.join('; ')}`);
    if (state.attachedContextSnippet) {
      skillLines.push(`Attached Local Project Files (Privacy Shield cleaned):\n${state.attachedContextSnippet}`);
    }
    if (followUpContext) {
      skillLines.push(followUpContext);
    }
    const skillsContext = skillLines.join('\n\n');
    const sessionId = `run-${now.toString(36)}`;
    const preset = state.swarmPreset;
    const multiAiBestAnswer = state.multiAiBestAnswer || preset === 'quality-race';

    const newSession: BuildSession = {
      id: sessionId,
      prompt,
      startedAt: now,
      completedAt: null,
      totalWallMs: null,
      summedWorkerMs: 0,
      speedupMultiplier: 1,
      totalTokens: 0,
      preset,
      multiAiBestAnswer,
      distinctAuditorProvider: false,
      phase: 'planning',
      phaseLabel: `Starting ${SWARM_PRESET_LABELS[preset].label} wave engine…`,
      plan: null,
      contract: null,
      raceResult: null,
      waves: [
        { wave: 0, label: 'Prep & Web Research', status: 'working', elapsedMs: null, detail: 'Starting…' },
        { wave: 1, label: 'Shared Plan & Contract', status: 'waiting', elapsedMs: null, detail: 'Waiting' },
        { wave: 2, label: 'Parallel Build Lanes', status: 'waiting', elapsedMs: null, detail: 'Waiting' },
        { wave: 3, label: '2nd-AI Check & Polish', status: 'waiting', elapsedMs: null, detail: 'Waiting' },
      ],
      lanes: [],
      findings: [],
      healedCount: 0,
      attachedSkillNames: activeSkills.map((k) => k.name),
      workers: [],
      rotations: [],
      secretsHiddenCount: scrubbed.totalRedacted + state.attachedSecretsHidden,
      undone: false,
      stopped: false,
    };

    set((s) => ({
      sessions: [newSession, ...s.sessions.slice(0, 14)],
      activeSessionId: sessionId,
      activeView: 'build',
      nowMs: now,
    }));

    const recordUsage = (
      accountId: string,
      event: UsageLogEvent,
      rl: RateLimitSnapshot | null,
      errorMsg: string | null,
      isRateLimited: boolean
    ) => {
      set((s) => {
        const nextAccounts = s.accounts.map((acc) => {
          if (acc.id !== accountId) return acc;
          const cooldownUntil = isRateLimited
            ? rl?.resetAtMs && rl.resetAtMs > Date.now()
              ? rl.resetAtMs
              : Date.now() + 60_000
            : acc.cooldownUntil;
          return {
            ...acc,
            status: (isRateLimited
              ? 'cooling'
              : errorMsg
                ? 'error'
                : 'ready') as AccountHealthState,
            lastError: errorMsg,
            lastLatencyMs: event.latencyMs > 0 ? event.latencyMs : acc.lastLatencyMs,
            cooldownUntil,
            rateLimitHeaders: rl ?? acc.rateLimitHeaders,
            usageEvents: [...acc.usageEvents.slice(-199), event],
          };
        });
        saveJson('accounts', nextAccounts);
        return { accounts: nextAccounts };
      });
    };

    const scoutRunner =
      state.autoScoutWeb && state.serverGeminiConfigured
        ? async () => {
            set({ isScouting: true });
            try {
              const res = await scoutLiveSkillsFromWeb(prompt);
              if (res.skill) {
                set((s) => {
                  const next = [res.skill!, ...s.skills];
                  saveJson('skills', next);
                  return { skills: next, isScouting: false };
                });
                return `Web guide (${res.skill.name}): ${res.skill.bestPractices.join('; ')}`;
              }
              set({ isScouting: false });
              return null;
            } catch {
              set({ isScouting: false });
              return null;
            }
          }
        : undefined;

    const result = await executeFourWaveSwarm({
      sessionId,
      prompt: scrubbed.sanitizedText,
      skillContext: skillsContext,
      accounts: get().accounts,
      preset,
      multiAiBestAnswer,
      preSwitchPct: get().autoSwitchThresholdPct,
      roleOverrides: get().roleOverrides,
      layerOverrides: get().layerOverrides,
      symbolMap: get().attachedSymbolMap,
      signal: controller.signal,
      scoutRunner,
      onUsageEvent: recordUsage,
      onProgress: (ev) => {
        if (controller.signal.aborted) return;
        const activeWave = ev.waves.find((w) => w.status === 'working');
        const totalSoFar = ev.totalWallMsSoFar;
        const speedupSoFar =
          totalSoFar > 0 && ev.summedWorkerMsSoFar > 0
            ? Math.max(1, Math.round((ev.summedWorkerMsSoFar / totalSoFar) * 10) / 10)
            : 1;
        set((s) => {
          const nextSessions = s.sessions.map((sess) => {
            if (sess.id !== sessionId) return sess;
            return {
              ...sess,
              phase: activeWave && activeWave.wave <= 1 ? ('planning' as const) : ('building' as const),
              phaseLabel: activeWave
                ? `Wave ${activeWave.wave}: ${activeWave.label} — ${activeWave.detail}`
                : 'Coordinating parallel lanes…',
              waves: ev.waves,
              lanes: ev.lanes,
              contract: ev.contract,
              raceResult: ev.raceResult,
              findings: ev.findings,
              rotations: ev.rotations,
              summedWorkerMs: ev.summedWorkerMsSoFar,
              speedupMultiplier: speedupSoFar,
              complexityProfile: ev.complexityProfile,
              activeLayerTrail: ev.activeLayerTrail,
              layerRepairs: ev.layerRepairs,
              resolvedFileCollisions: ev.resolvedFileCollisions,
            };
          });
          const latestRot = ev.rotations[ev.rotations.length - 1];
          const prevSess = s.sessions.find((x) => x.id === sessionId);
          const hasNewRotation = Boolean(latestRot && prevSess && ev.rotations.length > prevSess.rotations.length);
          return {
            sessions: nextSessions,
            ...(hasNewRotation
              ? { toast: `Switched from ${latestRot.fromName} to ${latestRot.toName}` }
              : {}),
          };
        });
      },
    });

    if (activeBuildAbort === controller) {
      activeBuildAbort = null;
    }

    if (controller.signal.aborted) {
      return;
    }

    const okLanes = result.lanes.filter((l) => l.status === 'done' || l.status === 'switched').length;

    set((s) => {
      const nextSessions = s.sessions.map((sess) => {
        if (sess.id !== sessionId || sess.stopped) return sess;
        return {
          ...sess,
          completedAt: Date.now(),
          totalWallMs: result.totalWallMs,
          summedWorkerMs: result.summedWorkerMs,
          speedupMultiplier: result.speedupMultiplier,
          totalTokens: result.totalTokens,
          distinctAuditorProvider: result.distinctAuditorProvider,
          contract: result.contract,
          raceResult: result.raceResult,
          waves: result.waves,
          lanes: result.lanes,
          findings: result.findings,
          rotations: result.rotations,
          healedCount: result.healedCount,
          complexityProfile: result.complexityProfile,
          activeLayerTrail: result.activeLayerTrail,
          layerRepairs: result.layerRepairs,
          resolvedFileCollisions: result.resolvedFileCollisions,
          phase: okLanes > 0 ? ('done' as const) : ('error' as const),
          phaseLabel:
            okLanes > 0
              ? `Finished · ${okLanes}/${result.lanes.length} lanes in ${(result.totalWallMs / 1000).toFixed(1)}s`
              : 'Could not complete — check account connections',
        };
      });
      saveJson('sessions', nextSessions);
      return {
        sessions: nextSessions,
        toast:
          okLanes > 0
            ? `Finished in ${(result.totalWallMs / 1000).toFixed(1)}s (${result.speedupMultiplier.toFixed(1)}x parallel speedup)`
            : 'Could not complete build — check connected accounts',
      };
    });
  },

  undoSession: (sessionId) => {
    set((s) => {
      const next = s.sessions.map((x) => (x.id === sessionId ? { ...x, undone: true } : x));
      saveJson('sessions', next);
      return { sessions: next, toast: 'Marked undone — ready to retry cleanly' };
    });
  },

  clearSessions: () => {
    saveJson('sessions', []);
    set({ sessions: [], activeSessionId: null, toast: 'Cleared build history' });
  },

  runLiveSkillScout: async (query) => {
    set({ isScouting: true });
    const res = await scoutLiveSkillsFromWeb(query);
    if (!res.skill) {
      set({ isScouting: false, toast: res.error || 'Could not search web right now' });
      return { ok: false, error: res.error };
    }
    set((s) => {
      const next = [res.skill!, ...s.skills];
      saveJson('skills', next);
      return {
        skills: next,
        isScouting: false,
        toast: res.latencyMs
          ? `Found web guide in ${(res.latencyMs / 1000).toFixed(1)}s`
          : 'Added live web guide',
      };
    });
    return { ok: true };
  },

  importSkillUrl: async (url) => {
    set({ isScouting: true });
    const res = await importSkillFromUrl(url);
    if (!res.skill) {
      set({ isScouting: false });
      return { ok: false, error: res.error };
    }
    set((s) => {
      const next = [res.skill!, ...s.skills];
      saveJson('skills', next);
      return { skills: next, isScouting: false, toast: `Imported "${res.skill!.name}"` };
    });
    return { ok: true };
  },

  toggleSkillPin: (id) =>
    set((s) => {
      const next = s.skills.map((k) => (k.id === id ? { ...k, pinned: !k.pinned } : k));
      saveJson('skills', next);
      return { skills: next };
    }),
  toggleSkillEnabled: (id) =>
    set((s) => {
      const next = s.skills.map((k) => (k.id === id ? { ...k, enabled: !k.enabled } : k));
      saveJson('skills', next);
      return { skills: next };
    }),
  addCustomSkill: (skill) =>
    set((s) => {
      const next = [skill, ...s.skills];
      saveJson('skills', next);
      return { skills: next, toast: `Attached "${skill.name}"` };
    }),
  removeCustomSkill: (id) =>
    set((s) => {
      const next = s.skills.filter((k) => k.id !== id);
      saveJson('skills', next);
      return { skills: next, toast: 'Removed skill' };
    }),
  togglePlugin: (id) =>
    set((s) => {
      const next = s.plugins.map((p) => (p.id === id ? { ...p, enabled: !p.enabled } : p));
      saveJson('plugins', next);
      return { plugins: next };
    }),

  resolveSafeAction: (id, decision) =>
    set((s) => ({
      pendingActions: s.pendingActions.map((a) => (a.id === id ? { ...a, status: decision } : a)),
      toast: decision === 'allowed' ? 'Allowed once' : 'Skipped action',
    })),

  createGatewayKeyAction: async (input) => {
    const created = await createGatewayKey(input);
    const next = [created.record, ...get().gatewayKeys];
    saveJson('gatewayKeys', next);
    set({
      gatewayKeys: next,
      toast: `Created key "${created.record.label}" — copy it now (shown only once).`,
    });
    return created;
  },

  toggleGatewayKeyPause: (id) =>
    set((s) => {
      const next = s.gatewayKeys.map((k) => {
        if (k.id !== id || k.status === 'revoked') return k;
        return { ...k, status: k.status === 'active' ? ('paused' as const) : ('active' as const) };
      });
      saveJson('gatewayKeys', next);
      return { gatewayKeys: next, toast: 'Updated API key status' };
    }),

  rotateGatewayKeyAction: async (id) => {
    const existing = get().gatewayKeys.find((k) => k.id === id);
    if (!existing) return null;
    const rotated = await rotateGatewayKey(existing);
    const next = [
      rotated.newRecord,
      ...get().gatewayKeys.map((k) => (k.id === id ? rotated.revokedRecord : k)),
    ];
    saveJson('gatewayKeys', next);
    set({
      gatewayKeys: next,
      toast: `Rotated "${existing.label}" — old key revoked.`,
    });
    return { newRecord: rotated.newRecord, plaintextKey: rotated.plaintextKey };
  },

  revokeGatewayKeyAction: (id) =>
    set((s) => {
      const next = s.gatewayKeys.map((k) =>
        k.id === id ? { ...k, status: 'revoked' as const } : k
      );
      saveJson('gatewayKeys', next);
      return { gatewayKeys: next, toast: 'API key revoked' };
    }),

  deleteGatewayKeyAction: (id) =>
    set((s) => {
      const next = s.gatewayKeys.filter((k) => k.id !== id);
      saveJson('gatewayKeys', next);
      return { gatewayKeys: next, toast: 'Removed API key record' };
    }),

  setGatewayEndpoint: (endpoint) =>
    set((s) => {
      const clean = endpoint.trim() || DEFAULT_GATEWAY_ENDPOINT;
      persistSettings(pickSettings(s, { gatewayEndpoint: clean }));
      return { gatewayEndpoint: clean };
    }),

  checkLocalGatewayHealth: async () => {
    const rawEndpoint = get().gatewayEndpoint.trim() || DEFAULT_GATEWAY_ENDPOINT;
    let healthUrl = '';
    try {
      const parsed = new URL(rawEndpoint);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Endpoint must start with http:// or https://');
      }
      healthUrl = `${parsed.origin}/health`;
    } catch (err) {
      set({
        gatewayStatus: {
          checked: true,
          checking: false,
          reachable: false,
          mode: null,
          connectedAccounts: null,
          activeKeys: null,
          message: err instanceof Error ? err.message : 'Enter a valid gateway URL.',
        },
      });
      return;
    }

    set((s) => ({ gatewayStatus: { ...s.gatewayStatus, checking: true } }));
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(healthUrl, { method: 'GET', signal: controller.signal });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        mode?: string;
        connectedAccounts?: number;
        activeKeys?: number;
      };
      if (!res.ok || !data.ok) {
        set({
          gatewayStatus: {
            checked: true,
            checking: false,
            reachable: false,
            mode: null,
            connectedAccounts: null,
            activeKeys: null,
            message: `No healthy QuantaPool gateway responded at ${healthUrl} (HTTP ${res.status}).`,
          },
        });
        return;
      }
      set({
        gatewayStatus: {
          checked: true,
          checking: false,
          reachable: true,
          mode: typeof data.mode === 'string' ? data.mode : 'local-companion',
          connectedAccounts: typeof data.connectedAccounts === 'number' ? data.connectedAccounts : null,
          activeKeys: typeof data.activeKeys === 'number' ? data.activeKeys : null,
          message: `Gateway online (${data.mode ?? 'local-companion'}) — ${data.connectedAccounts ?? 0} account(s), ${data.activeKeys ?? 0} active key(s).`,
        },
      });
    } catch {
      set({
        gatewayStatus: {
          checked: true,
          checking: false,
          reachable: false,
          mode: null,
          connectedAccounts: null,
          activeKeys: null,
          message:
            'No local gateway running right now. Start it on your laptop with "npm run gateway" or launch it from the Antigravity extension.',
        },
      });
    } finally {
      window.clearTimeout(timer);
    }
  },

  clearAllLocalData: () => {
    const s = get();
    for (const acc of s.accounts) {
      if (acc.secretRefId) deleteVaultSecret(acc.secretRefId);
    }
    if (typeof window !== 'undefined') {
      Object.keys(window.localStorage)
        .filter((k) => k.startsWith(STORAGE_PREFIX) || k.startsWith('quantapool.super.'))
        .forEach((k) => window.localStorage.removeItem(k));
    }
    set({
      accounts: [],
      skills: [],
      plugins: DEFAULT_PLUGINS,
      sessions: [],
      activeSessionId: null,
      pendingActions: [],
      gatewayKeys: [],
      toast: 'All local accounts and history cleared',
    });
  },

  runSelfTestDiagnostics: async () => {
    const results: HealthCheckItem[] = [];

    // 1. Live server health check
    const tSrv = performance.now();
    try {
      const r = await fetch('/api/health');
      const d = (await r.json()) as { ok?: boolean; geminiConfigured?: boolean };
      results.push({
        id: 'server-health',
        label: 'Backend Server & Gemini Key Check',
        ok: r.ok && Boolean(d.ok),
        durationMs: Math.round((performance.now() - tSrv) * 10) / 10,
        detail: d.geminiConfigured
          ? 'Server online with built-in Gemini configured.'
          : 'Server online (add provider accounts or set server key).',
      });
    } catch {
      results.push({
        id: 'server-health',
        label: 'Backend Server & Gemini Key Check',
        ok: false,
        durationMs: Math.round((performance.now() - tSrv) * 10) / 10,
        detail: 'Server health route unreachable.',
      });
    }

    // 2. AES-GCM encrypted vault round-trip
    const vaultRes = await runVaultCryptoSelfTest();
    results.push({
      id: 'crypto-vault',
      label: 'Encrypted Local Secret Vault',
      ok: vaultRes.ok,
      durationMs: vaultRes.durationMs,
      detail: vaultRes.detail,
    });

    // 3. Privacy Shield live redaction check
    const tDlp = performance.now();
    const probe = 'OPENAI_API_KEY="sk-live-test0000000000000000"';
    const scrubbed = runDlpFirewall(probe, true);
    results.push({
      id: 'privacy-shield',
      label: 'Privacy Shield Redaction Check',
      ok: scrubbed.totalRedacted > 0 && !scrubbed.sanitizedText.includes('sk-live-test'),
      durationMs: Math.round((performance.now() - tDlp) * 10) / 10,
      detail: `Hid ${scrubbed.totalRedacted} sensitive test value(s) before dispatch.`,
    });

    // 4. Real-state failover router check (uses isolated in-memory test objects, never modifies store)
    const tFail = performance.now();
    const mockA: ConnectedAccount = {
      id: 'probe-a',
      name: 'Probe A',
      group: 'groq',
      groupLabel: 'Groq',
      model: 'probe',
      endpoint: '',
      emailOrHint: '',
      secretRefId: null,
      enabled: true,
      pinned: false,
      status: 'ready',
      lastError: null,
      lastLatencyMs: 90,
      cooldownUntil: null,
      cap5hTokens: 1000,
      cap8hTokens: 0,
      capDailyTokens: 0,
      capWeeklyTokens: 0,
      capDailyRequests: 0,
      usageEvents: [],
      rateLimitHeaders: null,
      createdAt: Date.now(),
    };
    const mockB: ConnectedAccount = { ...mockA, id: 'probe-b', name: 'Probe B', lastLatencyMs: 120 };
    const failover = await invokeWithAutoFailover({
      accounts: [mockA, mockB],
      prompt: 'health-check',
      autoSwitchThresholdPct: DEFAULT_PRE_SWITCH_PCT,
      invoker: async ({ account }) =>
        account.id === 'probe-a'
          ? {
              ok: false,
              accountId: account.id,
              accountName: account.name,
              model: 'probe',
              outputText: '',
              latencyMs: 1,
              status: 429,
              inputTokens: 0,
              outputTokens: 0,
              totalTokens: 0,
              rateLimitSnapshot: null,
              error: 'Rate limited',
            }
          : {
              ok: true,
              accountId: account.id,
              accountName: account.name,
              model: 'probe',
              outputText: 'ok',
              latencyMs: 1,
              status: 200,
              inputTokens: 1,
              outputTokens: 1,
              totalTokens: 2,
              rateLimitSnapshot: null,
            },
    });
    results.push({
      id: 'failover-router',
      label: 'Rate-Limit Auto-Switch Router',
      ok: Boolean(failover.result?.ok && failover.switchedFrom === 'Probe A'),
      durationMs: Math.round((performance.now() - tFail) * 10) / 10,
      detail:
        failover.result?.ok && failover.switchedFrom
          ? `Switched from ${failover.switchedFrom} to ${failover.result.accountName} without dropping prompt.`
          : 'Auto-switch verification failed.',
    });

    return results;
  },
}));
