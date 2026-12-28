export type SwarmProviderId =
  | 'google'
  | 'openai'
  | 'anthropic'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'mistral'
  | 'together'
  | 'fireworks'
  | 'manus'
  | 'devin'
  | 'ollama'
  | 'custom-mcp';

export type SwarmAuthMode = 'google-oauth-pkce' | 'api-key' | 'session-bridge' | 'mcp-endpoint' | 'local-endpoint';

export type SwarmSkillId =
  | 'architect'
  | 'turbo-coder'
  | 'ui-ux'
  | 'debugger-security'
  | 'test-refactor'
  | 'context-docs';

export type RoutingPresetId = 'auto-optimize' | 'fastest-speed' | 'save-quota';

export type ConnectionHealth = 'connected' | 'syncing' | 'cooldown' | 'reauth-needed' | 'paused';

export type WindowKey = 'rpm' | 'tpm' | 'window5h' | 'window8h' | 'daily24h' | 'weekly7d' | 'monthly30d';

export type BillingMode = 'prepaid' | 'subscription' | 'free-tier';

export interface SwarmModelSpec {
  id: string;
  label: string;
  enabled: boolean;
  contextWindowK: number;
  baseTtftMs: number;
  baseTps: number;
  costPer1kInput: number;
  costPer1kOutput: number;
  skills: SwarmSkillId[];
}

export interface SwarmUsageEvent {
  timestamp: number;
  inputTokens: number;
  outputTokens: number;
  requests: number;
  costUsd: number;
}

export interface MultiWindowLimits {
  rpm: number;
  tpm: number;
  window5hRequests: number;
  window5hTokens: number;
  window8hTokens: number;
  dailyRequests: number;
  dailyTokens: number;
  weeklyTokens: number;
  monthlyTokens: number;
}

export interface CreditPoolInfo {
  billingMode: BillingMode;
  dollarCreditsRemaining: number;
  dollarCreditsTotal: number;
  inputTokensRemaining: number;
  outputTokensRemaining: number;
  freeTierCapUsd?: number;
}

export interface SwarmAccount {
  id: string;
  name: string;
  provider: SwarmProviderId;
  authMode: SwarmAuthMode;
  identifier: string; // email or endpoint
  secretKeyRef: string;
  priorityWeight: number; // 1 = highest priority, 5 = fallback
  pinned: boolean;
  enabled: boolean;
  isLocalEndpoint?: boolean;
  connectionHealth: ConnectionHealth;
  http2KeepAlive: boolean;
  poolState: 'warm' | 'priming' | 'cooldown';
  ttftMs: number;
  tps: number;
  limits: MultiWindowLimits;
  credits: CreditPoolInfo;
  models: SwarmModelSpec[];
  usageEvents: SwarmUsageEvent[];
  cooldownUntil: number | null;
  lastError: string | null;
  lastSyncedAt: number;
  notes?: string;
}

export interface WindowTelemetrySnapshot {
  key: WindowKey;
  label: string;
  used: number;
  limit: number;
  remaining: number;
  usedPct: number;
  remainingPct: number;
  resetInMs: number;
  resetCountdown: string;
  resetLocalTime: string;
}

export interface AccountFullTelemetry {
  accountId: string;
  effectiveHealth: ConnectionHealth;
  healthLabel: string;
  bindingPctLeft: number; // tightest rolling quota left %
  bindingUsedPct: number;
  windows: Record<WindowKey, WindowTelemetrySnapshot>;
  tokensPerMinute: number;
  creditsPerHourUsd: number;
  tokensToday: number;
  tokensThisWeek: number;
  inputTokensUsedToday: number;
  outputTokensUsedToday: number;
  costTodayUsd: number;
  timeToEmptyMins: number | null;
  timeToEmptyLabel: string;
  estimatedPromptsRemaining: number;
  nextResetInMs: number;
  nextResetCountdown: string;
  nextResetLocalTime: string;
  failoverTargetName: string | null;
}

export interface ForecastSeriesPoint {
  offsetMin: number;
  label: string;
  poolPctLeft: number;
  primaryPctLeft: number;
  creditsLeftUsd: number;
  predictedTokens: number;
}

export interface GlobalSwarmTelemetry {
  totalAccounts: number;
  activeAccounts: number;
  healthyAccounts: number;
  warningAccounts: number;
  cooldownAccounts: number;
  reauthAccounts: number;
  swarmHealthScore: number; // 0-100 derived strictly from ready% & headroom
  avgTtftMs: number;
  avgTps: number;
  totalTokensPerMinute: number;
  totalCreditsRemainingUsd: number;
  totalCreditsPoolUsd: number;
  totalTokensRemaining: number;
  totalTokensToday: number;
  totalTokensThisWeek: number;
  totalPromptsRemaining: number;
  nextResetAccountName: string | null;
  nextResetCountdown: string;
  nextResetLocalTime: string;
  forecastSeries: ForecastSeriesPoint[];
  byAccountId: Record<string, AccountFullTelemetry>;
}

export interface SkillRoutingRule {
  skillId: SwarmSkillId;
  preferredAccountId: string | 'auto';
  preferredModelId: string | 'auto';
  preferredProviders: SwarmProviderId[];
  minContextK: number;
}

export type SwarmNodeStatus =
  | 'queued'
  | 'thinking'
  | 'streaming'
  | 'switched'
  | 'completed'
  | 'failed';

export interface SwarmDagNode {
  id: string;
  skillId: SwarmSkillId;
  skillLabel: string;
  title: string;
  objective: string;
  wave: number;
  dependsOn: string[];
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  accountId: string;
  accountName: string;
  provider: SwarmProviderId;
  modelId: string;
  modelLabel: string;
  status: SwarmNodeStatus;
  ttftMs: number;
  tps: number;
  progressPct: number;
  streamedTokens: number;
  costUsd: number;
  startedOffsetMs: number;
  durationMs: number;
  isLocalRoute?: boolean;
  failoverFromName?: string;
  failoverReason?: string;
  outputPreview: string;
  codeDiff?: string;
}

export interface SwarmHandoffLog {
  id: string;
  timestamp: number;
  nodeId: string;
  nodeTitle: string;
  fromAccountName: string;
  toAccountName: string;
  reason: string;
  contextHash: string;
  preservedFiles: string[];
}

// --- Zero-Trust Security, DLP & HITL Types ---

export type DlpFindingType =
  | 'api-key'
  | 'jwt'
  | 'private-key'
  | 'env-secret'
  | 'db-uri'
  | 'bearer-token';

export interface DlpRuleMatch {
  token: string;
  type: DlpFindingType;
  label: string;
  preview: string;
}

export interface DlpScanResult {
  sanitizedText: string;
  matches: DlpRuleMatch[];
  tokenMap: Record<string, string>;
  injectionWarnings: string[];
  totalRedacted: number;
}

export type HitlMode = 'safe' | 'balanced' | 'auto-sandbox';

export type HitlActionCategory =
  | 'terminal-exec'
  | 'file-delete'
  | 'package-install'
  | 'git-push'
  | 'file-edit'
  | 'mcp-write';

export interface HitlApprovalRequest {
  id: string;
  timestamp: number;
  category: HitlActionCategory;
  title: string;
  commandOrTarget: string;
  requestedBy: string;
  riskLevel: 'high' | 'medium' | 'low';
  status: 'pending' | 'approved' | 'denied';
  reason: string;
}

export type AuditEventType =
  | 'dlp-redaction'
  | 'injection-blocked'
  | 'hitl-decision'
  | 'plugin-call'
  | 'file-diff'
  | 'failover'
  | 'cross-audit'
  | 'rollback'
  | 'local-route'
  | 'account-auth';

export interface AuditLogEntry {
  id: string;
  timestamp: number;
  type: AuditEventType;
  actor: string;
  summary: string;
  detail: string;
  severity: 'info' | 'warning' | 'critical' | 'secure';
  integrityHash: string;
  checkpointId?: string;
}

export interface SecurityCheckpoint {
  id: string;
  timestamp: number;
  runId: string;
  label: string;
  promptSnippet: string;
  filesSnapshotted: string[];
  diffSummary: string;
  rolledBack: boolean;
}

// --- Claude-Grade 6-Stage Loop & Cross-Audit ---

export type ClaudeStageId =
  | 'plan'
  | 'repo-intel'
  | 'tool-exec'
  | 'diff-patch'
  | 'verify'
  | 'self-heal';

export interface ClaudeStageStep {
  id: ClaudeStageId;
  stageNumber: number;
  label: string;
  status: 'completed' | 'running' | 'pending' | 'healed';
  summary: string;
  detail: string;
  durationMs: number;
}

export interface CrossAuditReport {
  enabled: boolean;
  authorAccountName: string;
  authorModelLabel: string;
  authorProvider: SwarmProviderId;
  auditorAccountName: string;
  auditorModelLabel: string;
  auditorProvider: SwarmProviderId;
  verdict: 'verified-clean' | 'minor-notes' | 'blocked';
  checksPassed: string[];
  findings: string[];
  auditedAt: number;
}

export type SlashCommandId = '/review' | '/refactor' | '/secure' | '/architect' | '/diff' | '/test';

// --- Extensible Plugin, Skill & MCP Hub ---

export type PluginCapabilityScope =
  | 'read:workspace'
  | 'write:workspace'
  | 'net:none'
  | 'net:egress'
  | 'exec:blocked'
  | 'exec:sandbox'
  | 'secrets:denied';

export type LifecycleHookEvent =
  | 'PrePlan'
  | 'PreToolUse'
  | 'PostEdit'
  | 'PreCommit'
  | 'OnFailover';

export interface SkillPack {
  id: string;
  name: string;
  slug: string;
  description: string;
  boundSkillId: SwarmSkillId;
  slashCommand?: SlashCommandId;
  enabled: boolean;
  builtIn: boolean;
  instructions: string;
  sourceLabel: string;
  version: string;
}

export interface McpPlugin {
  id: string;
  name: string;
  description: string;
  endpoint: string;
  enabled: boolean;
  health: 'healthy' | 'syncing' | 'blocked';
  scopes: PluginCapabilityScope[];
  lastCheckedAt: number;
  callsCount: number;
  category: 'scm' | 'database' | 'design' | 'browser' | 'observability' | 'docs' | 'custom';
}

export interface LifecycleHookRule {
  id: string;
  event: LifecycleHookEvent;
  label: string;
  description: string;
  pluginId: string;
  pluginName: string;
  enabled: boolean;
  mode: 'enforce' | 'advise';
}

export interface SwarmRun {
  id: string;
  prompt: string;
  slashCommand?: SlashCommandId;
  preset: RoutingPresetId;
  startedAt: number;
  status: 'running' | 'completed';
  nodes: SwarmDagNode[];
  handoffs: SwarmHandoffLog[];
  totalTokens: number;
  totalCostUsd: number;
  effectiveLatencyMs: number;
  sequentialLatencyMs: number;
  speedupPct: number;
  activeFiles: string[];
  localRoutedFiles: string[];
  appliedHooks: string[];
  dlpScan: DlpScanResult;
  claudeStages: ClaudeStageStep[];
  crossAudit?: CrossAuditReport;
  checkpointId: string;
  progressPct: number;
}

export type SwarmViewId = 'studio' | 'plugins' | 'radar' | 'credits' | 'security';
export type SwarmLayoutMode = 'command-center' | 'compact-sidebar';
export type AnalyticsSortKey = 'credits' | 'latency' | 'reset' | 'capacity';
