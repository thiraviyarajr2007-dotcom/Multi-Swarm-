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
import { AuditFinding, LockedInterfaceContract } from '../engine/swarmBlackboard';
import { SpeculativeRaceResult } from '../engine/speculativeRacer';
import {
  WaveLaneTelemetry,
  WaveSummaryTelemetry,
  executeFourWaveSwarm,
} from '../engine/waveOrchestrator';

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

function saveJson(key: string, val: unknown): void {
  if (typeof window === 'undefined') return;
  queueMicrotask(() => {
    try {
      window.localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(val));
    } catch {
      // Ignore storage quota errors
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
  serverGeminiConfigured: boolean | null;
  serverGoogleClientIdConfigured: boolean;
  appUrl: string | null;
  serverHealthChecked: boolean;
  onboardingOpen: boolean;
  onboardingProviderGroup: ProviderGroupId | null;
  isScouting: boolean;
  toast: string | null;
  nowMs: number;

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

  startRealBuild: (prompt: string) => Promise<void>;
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
  clearAllLocalData: () => void;
  runSelfTestDiagnostics: () => Promise<HealthCheckItem[]>;
}

const bootNow = Date.now();
const initialAccounts = loadJson<ConnectedAccount[]>('accounts', []);
const initialSkills = loadJson<ScoutedSkill[]>('skills', []);
const initialPlugins = loadJson<SimplePlugin[]>('plugins', DEFAULT_PLUGINS);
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
  serverGeminiConfigured: null,
  serverGoogleClientIdConfigured: false,
  appUrl: null,
  serverHealthChecked: false,
  onboardingOpen: false,
  onboardingProviderGroup: null,
  isScouting: false,
  toast: null,
  nowMs: bootNow,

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

  startRealBuild: async (rawPrompt) => {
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

    const now = Date.now();
    const scrubbed = runDlpFirewall(prompt, state.privacyShield);
    const activeSkills = state.skills.filter((k) => k.enabled);
    const skillsContext = activeSkills
      .map((k) => `- ${k.name}: ${k.bestPractices.join('; ')}`)
      .join('\n');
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
      secretsHiddenCount: scrubbed.totalRedacted,
      undone: false,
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
      scoutRunner,
      onUsageEvent: recordUsage,
      onProgress: (ev) => {
        const activeWave = ev.waves.find((w) => w.status === 'working');
        const totalSoFar = ev.totalWallMsSoFar;
        const speedupSoFar =
          totalSoFar > 0 && ev.summedWorkerMsSoFar > 0
            ? Math.max(1, Math.round((ev.summedWorkerMsSoFar / totalSoFar) * 10) / 10)
            : 1;
        set((s) => {
          const nextSessions = s.sessions.map((sess) => {
            if (sess.id !== sessionId) return sess;
            const prevRotCount = sess.rotations.length;
            const nextRot = ev.rotations.length > prevRotCount ? ev.rotations[ev.rotations.length - 1] : null;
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
              ...(nextRot ? { toast: undefined } : {}),
            };
          });
          return {
            sessions: nextSessions,
            ...(ev.rotations.length > 0
              ? { toast: `Switched from ${ev.rotations[ev.rotations.length - 1].fromName} to ${ev.rotations[ev.rotations.length - 1].toName}` }
              : {}),
          };
        });
      },
    });

    const okLanes = result.lanes.filter((l) => l.status === 'done' || l.status === 'switched').length;

    set((s) => {
      const nextSessions = s.sessions.map((sess) => {
        if (sess.id !== sessionId) return sess;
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
