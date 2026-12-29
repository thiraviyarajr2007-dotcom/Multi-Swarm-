import { FormEvent, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  Layers,
  Plus,
  RotateCcw,
  Send,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  Trophy,
  Zap,
} from 'lucide-react';
import { BuildSession } from '../../store/superAgentStore';
import { SWARM_PRESET_LABELS, SwarmExecutionPreset } from '../../engine/roleDispatcher';
import { WORKER_ROLE_LABELS } from '../../engine/superPlanner';

interface BuildViewProps {
  accountCount: number;
  serverGeminiConfigured: boolean | null;
  sessions: BuildSession[];
  activeSessionId: string | null;
  privacyShield: boolean;
  autoScoutWeb: boolean;
  isScouting: boolean;
  swarmPreset: SwarmExecutionPreset;
  multiAiBestAnswer: boolean;
  onSelectSession: (id: string) => void;
  onStartBuild: (prompt: string) => void;
  onConnectBuiltInGemini: () => void;
  onOpenAddAccount: () => void;
  onToggleAutoScout: (on: boolean) => void;
  onSetSwarmPreset: (preset: SwarmExecutionPreset) => void;
  onToggleMultiAiBestAnswer: (on: boolean) => void;
  onUndo: (sessionId: string) => void;
  onClearHistory: () => void;
}

const PRESET_ORDER: SwarmExecutionPreset[] = ['max-free', 'balanced', 'quality-race'];

export function BuildView({
  accountCount,
  serverGeminiConfigured,
  sessions,
  activeSessionId,
  privacyShield,
  autoScoutWeb,
  isScouting,
  swarmPreset,
  multiAiBestAnswer,
  onSelectSession,
  onStartBuild,
  onConnectBuiltInGemini,
  onOpenAddAccount,
  onToggleAutoScout,
  onSetSwarmPreset,
  onToggleMultiAiBestAnswer,
  onUndo,
  onClearHistory,
}: BuildViewProps) {
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [expandedLanes, setExpandedLanes] = useState<Record<string, boolean>>({});
  const [showSharedTypes, setShowSharedTypes] = useState(false);

  const session = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? sessions[0] ?? null,
    [sessions, activeSessionId]
  );

  const toggleLane = (id: string) => {
    setExpandedLanes((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (accountCount === 0) {
      setError('Connect an account first before sending a build request.');
      return;
    }
    if (prompt.trim().length < 4) {
      setError('Tell me what you want to build in a few words.');
      return;
    }
    setError(null);
    onStartBuild(prompt.trim());
  };

  const isRunning = session?.phase === 'planning' || session?.phase === 'building';
  const hasWaveData = Boolean(session && (session.waves.length > 0 || session.lanes.length > 0));

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Calm Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F5F5F5]">
            What would you like to build?
          </h1>
          <p className="mt-1 text-sm text-[#A1A1AA]">
            Send one request — your connected agents plan once, build side-by-side, and check each other in real time.
          </p>
        </div>

        {session && (
          <button
            type="button"
            onClick={onClearHistory}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#262626] bg-[#141414] px-3 py-1.5 text-xs text-[#A1A1AA] hover:text-[#F5F5F5] cursor-pointer shrink-0 self-start sm:self-auto"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear History
          </button>
        )}
      </div>

      {/* Prompt Bar with Mode Selector & Multi-AI Best Answer toggle */}
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-[#262626] bg-[#141414] p-4 space-y-3 focus-within:border-[#D97757]/50 transition-colors"
        noValidate
      >
        <textarea
          rows={2}
          data-testid="prompt-input"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={
            accountCount === 0
              ? 'Connect an account below to send your first real build request…'
              : 'Describe what you want to build or improve…'
          }
          aria-label="Describe what to build"
          className="w-full resize-none bg-transparent text-sm text-[#F5F5F5] placeholder:text-[#71717A] focus:outline-none leading-relaxed"
        />

        {error && (
          <p role="alert" data-testid="prompt-error" className="text-xs text-amber-400">
            {error}
          </p>
        )}

        {/* Speed & Quality Mode Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 border-t border-[#262626]">
          <div
            role="radiogroup"
            data-testid="mode-selector"
            aria-label="Build speed mode"
            className="grid w-full grid-cols-3 sm:inline-flex sm:w-auto items-center gap-1 rounded-xl border border-[#262626] bg-[#0A0A0A] p-1"
          >
            {PRESET_ORDER.map((preset) => {
              const meta = SWARM_PRESET_LABELS[preset];
              const active = swarmPreset === preset;
              const modeTestId =
                preset === 'max-free' ? 'mode-max-free' : preset === 'balanced' ? 'mode-hyper-swarm' : 'mode-best-of-n';
              return (
                <button
                  key={preset}
                  type="button"
                  role="radio"
                  data-testid={modeTestId}
                  aria-checked={active}
                  onClick={() => onSetSwarmPreset(preset)}
                  title={meta.description}
                  className={`inline-flex items-center justify-center gap-1 sm:gap-1.5 rounded-lg px-1.5 sm:px-2.5 py-1.5 sm:py-1 text-[10px] sm:text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#D97757] text-[#0A0A0A]'
                      : 'text-[#A1A1AA] hover:text-[#F5F5F5]'
                  }`}
                >
                  {preset === 'max-free' ? (
                    <Zap className="h-3 w-3" aria-hidden="true" />
                  ) : preset === 'balanced' ? (
                    <Layers className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <Trophy className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>{meta.shortLabel}</span>
                  {preset === 'balanced' && !active && (
                    <span className="hidden sm:inline text-[9px] text-[#71717A]">Recommended</span>
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            role="switch"
            data-testid="toggle-multi-ai-best-answer"
            aria-checked={multiAiBestAnswer || swarmPreset === 'quality-race'}
            onClick={() => onToggleMultiAiBestAnswer(!multiAiBestAnswer)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
              multiAiBestAnswer || swarmPreset === 'quality-race'
                ? 'border-[#10B981]/50 bg-[#10B981]/12 text-[#10B981]'
                : 'border-[#262626] bg-[#1C1C1C] text-[#A1A1AA] hover:text-[#F5F5F5]'
            }`}
          >
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            Multi-AI Best Answer
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#262626]/70">
          <div className="flex items-center gap-3">
            <button
              type="button"
              data-testid="toggle-web-research"
              onClick={() => onToggleAutoScout(!autoScoutWeb)}
              disabled={!serverGeminiConfigured}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] transition-colors cursor-pointer disabled:opacity-45 ${
                autoScoutWeb
                  ? 'border-[#D97757]/50 bg-[#D97757]/12 text-[#D97757]'
                  : 'border-[#262626] bg-[#1C1C1C] text-[#A1A1AA] hover:text-[#F5F5F5]'
              }`}
            >
              <Compass className="h-3 w-3" aria-hidden="true" />
              {isScouting ? 'Searching web…' : autoScoutWeb ? 'Web Research: On' : 'Web Research: Off'}
            </button>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-[#10B981]">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {privacyShield ? 'Privacy Shield: On' : 'Shield Off'}
            </span>
            <button
              type="submit"
              data-testid="prompt-submit"
              disabled={Boolean(isRunning)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#F5F5F5] px-3.5 py-1.5 text-xs font-semibold text-[#0A0A0A] hover:bg-white disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Send className="h-3 w-3" aria-hidden="true" />
              {isRunning ? 'Building…' : 'Start Building'}
            </button>
          </div>
        </div>
      </form>

      {/* Calm First-Time Setup Wizard when Zero Accounts Connected */}
      {accountCount === 0 && !session && (
        <section className="rounded-2xl border border-[#262626] bg-[#141414] p-6 sm:p-8 space-y-6">
          <div className="text-center space-y-2">
            <h2 className="text-lg font-semibold text-[#F5F5F5]">Welcome to QuantaPool</h2>
            <p className="mx-auto max-w-lg text-xs leading-relaxed text-[#A1A1AA]">
              Zero sample accounts or fake usage stats — connect your first real account in seconds to run parallel builders and track live quotas.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-[#262626] bg-[#0A0A0A] p-4 space-y-1.5">
              <span className="text-[11px] font-semibold text-[#D97757]">Step 1</span>
              <p className="text-xs font-semibold text-[#F5F5F5]">Connect an account</p>
              <p className="text-[11px] text-[#71717A]">
                Link Google, OpenRouter, Groq, OpenAI, Claude, or a local Ollama server.
              </p>
            </div>
            <div className="rounded-xl border border-[#262626] bg-[#0A0A0A] p-4 space-y-1.5">
              <span className="text-[11px] font-semibold text-[#10B981]">Step 2</span>
              <p className="text-xs font-semibold text-[#F5F5F5]">Pick a team preset</p>
              <p className="text-[11px] text-[#71717A]">
                Choose Max Free Power, Hyper-Swarm, or Best-of-N Ultra above.
              </p>
            </div>
            <div className="rounded-xl border border-[#262626] bg-[#0A0A0A] p-4 space-y-1.5">
              <span className="text-[11px] font-semibold text-[#F5F5F5]">Step 3</span>
              <p className="text-xs font-semibold text-[#F5F5F5]">Send one prompt</p>
              <p className="text-[11px] text-[#71717A]">
                Agents share one plan, build in parallel, and auto-switch at 85%.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            {serverGeminiConfigured && (
              <button
                type="button"
                data-testid="wizard-connect-gemini"
                onClick={onConnectBuiltInGemini}
                className="inline-flex items-center gap-2 rounded-xl bg-[#D97757] px-4 py-2 text-xs font-semibold text-[#0A0A0A] hover:bg-[#E28567] transition-colors cursor-pointer"
              >
                <Server className="h-3.5 w-3.5" />
                Connect Built-in Gemini
              </button>
            )}
            <button
              type="button"
              data-testid="wizard-add-account"
              onClick={onOpenAddAccount}
              className="inline-flex items-center gap-2 rounded-xl border border-[#262626] bg-[#1C1C1C] px-4 py-2 text-xs font-medium text-[#F5F5F5] hover:border-[#3A3A3A] transition-colors cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Provider Account
            </button>
          </div>
        </section>
      )}

      {/* Ready Empty State when Accounts Connected but No Runs Yet */}
      {accountCount > 0 && !session && (
        <div className="rounded-2xl border border-dashed border-[#262626] bg-[#0F0F0F] px-6 py-10 text-center space-y-2">
          <p className="text-sm font-medium text-[#F5F5F5]">Ready for your first parallel build</p>
          <p className="text-xs text-[#71717A]">
            {accountCount} account{accountCount === 1 ? '' : 's'} connected · Mode: {SWARM_PRESET_LABELS[swarmPreset].label}. Describe a task above to start.
          </p>
        </div>
      )}

      {/* Real Active Session */}
      {session && (
        <div className="space-y-4 claude-slide-up">
          {/* Calm Live Progress Header Strip */}
          <div className="rounded-2xl border border-[#262626] bg-[#141414] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  session.phase === 'done'
                    ? 'bg-[#10B981]'
                    : session.phase === 'error'
                      ? 'bg-amber-400'
                      : 'bg-[#D97757] claude-breathe'
                }`}
              />
              <span className="text-xs font-medium text-[#F5F5F5]">
                {session.undone
                  ? 'Undone · Ready to try again'
                  : session.lanes.length > 0
                    ? `${session.lanes.length} Agents working together`
                    : session.phaseLabel}
              </span>

              {session.totalWallMs !== null && session.summedWorkerMs > 0 && (
                <span className="text-[11px] font-medium text-[#10B981] tabular-nums">
                  • ~{session.speedupMultiplier.toFixed(1)}x faster than single AI
                </span>
              )}

              {session.secretsHiddenCount > 0 && (
                <span className="rounded-md bg-[#10B981]/10 border border-[#10B981]/25 px-2 py-0.5 text-[11px] text-[#10B981]">
                  {session.secretsHiddenCount} private value{session.secretsHiddenCount === 1 ? '' : 's'} hidden
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {session.totalWallMs !== null && session.summedWorkerMs > 0 && (
                <span className="hidden sm:inline text-[11px] text-[#A1A1AA] tabular-nums">
                  Total time: {(session.totalWallMs / 1000).toFixed(1)}s vs. {(session.summedWorkerMs / 1000).toFixed(1)}s single-AI work
                </span>
              )}
              <button
                type="button"
                onClick={() => onUndo(session.id)}
                disabled={session.undone}
                className="inline-flex items-center gap-1 rounded-lg border border-[#262626] bg-[#0A0A0A] px-2.5 py-1 text-[11px] text-[#A1A1AA] hover:text-[#F5F5F5] disabled:opacity-40 transition-colors cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                {session.undone ? 'Undone' : 'Undo Step'}
              </button>
            </div>
          </div>

          {/* 4-Wave Strip */}
          {session.waves.length > 0 && (
            <section aria-label="Build waves" className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {session.waves.map((w) => (
                <div
                  key={w.wave}
                  className={`rounded-xl border px-3.5 py-3 space-y-1 transition-colors ${
                    w.status === 'working'
                      ? 'border-[#D97757]/50 bg-[#D97757]/8'
                      : 'border-[#262626] bg-[#141414]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[#F5F5F5] flex items-center gap-1.5">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          w.status === 'done'
                            ? 'bg-[#10B981]'
                            : w.status === 'error'
                              ? 'bg-amber-400'
                              : w.status === 'working'
                                ? 'bg-[#D97757] claude-breathe'
                                : 'bg-[#52525B]'
                        }`}
                      />
                      Wave {w.wave}
                    </span>
                    {w.elapsedMs !== null && (
                      <span className="text-[10px] text-[#71717A] tabular-nums">
                        {(w.elapsedMs / 1000).toFixed(1)}s
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] font-medium text-[#D4D4D8] truncate">{w.label}</p>
                  <p className="text-[10px] text-[#71717A] line-clamp-2">{w.detail}</p>
                </div>
              ))}
            </section>
          )}

          {/* Switch Notice Banner (real failover events only) */}
          {session.rotations.length > 0 && (
            <div className="rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-4 py-2 text-[11px] text-[#F59E0B] flex flex-wrap items-center justify-between gap-2">
              <span>
                Auto-switched {session.rotations[0].fromName} → {session.rotations[0].toName} ({session.rotations[0].reason})
              </span>
              {session.rotations.length > 1 && (
                <span className="text-[10px] opacity-80">+{session.rotations.length - 1} more</span>
              )}
            </div>
          )}

          {/* Best-of-N Winner Badge */}
          {session.raceResult?.winner && (
            <div className="rounded-2xl border border-[#10B981]/30 bg-[#10B981]/8 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Trophy className="h-4 w-4 text-[#10B981] shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#F5F5F5]">
                    Best-of-N Winner: {session.raceResult.winner.accountName} ({session.raceResult.winner.model})
                  </p>
                  <p className="text-[11px] text-[#A1A1AA] truncate">
                    Score {session.raceResult.winner.score}/100 · {session.raceResult.winner.reasons.join(' · ')}
                  </p>
                </div>
              </div>
              <span className="text-[11px] text-[#10B981] tabular-nums shrink-0">
                Beat {session.raceResult.runnersUp.length} other{session.raceResult.runnersUp.length === 1 ? '' : 's'} in {(session.raceResult.totalWallMs / 1000).toFixed(1)}s
              </span>
            </div>
          )}

          {/* Locked Shared Plan & Smart Upgrades */}
          {session.contract && (
            <section className="rounded-2xl border border-[#262626] bg-[#141414] p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#F5F5F5]">Shared Plan &amp; Smart Upgrades</h2>
                  <p className="mt-0.5 text-xs text-[#A1A1AA]">{session.contract.summary}</p>
                </div>
                <span className="text-[10px] text-[#71717A] shrink-0">
                  Locked by {session.contract.architectAccountName}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {session.contract.coreGoals.map((goal, idx) => (
                  <div
                    key={`core-${idx}`}
                    className="flex items-start gap-2.5 rounded-xl border border-[#262626] bg-[#0F0F0F] px-3.5 py-2.5"
                  >
                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded bg-[#D97757]/15 text-[#D97757]">
                      <Check className="h-2.5 w-2.5" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs text-[#F5F5F5]">{goal}</p>
                      <p className="text-[10px] text-[#71717A]">Core Goal</p>
                    </div>
                  </div>
                ))}
                {session.contract.smartUpgrades.map((up, idx) => (
                  <div
                    key={`up-${idx}`}
                    className="flex items-start gap-2.5 rounded-xl border border-[#262626] bg-[#0F0F0F] px-3.5 py-2.5"
                  >
                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded bg-[#10B981]/15 text-[#10B981]">
                      <Sparkles className="h-2.5 w-2.5" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs text-[#F5F5F5]">{up}</p>
                      <p className="text-[10px] text-[#71717A]">Smart Upgrade</p>
                    </div>
                  </div>
                ))}
              </div>

              {session.contract.sharedTypes.trim() && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setShowSharedTypes((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] text-[#A1A1AA] hover:text-[#F5F5F5] cursor-pointer"
                  >
                    {showSharedTypes ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    {showSharedTypes ? 'Hide shared definitions' : 'Show shared definitions'}
                  </button>
                  {showSharedTypes && (
                    <pre className="mt-2 max-h-48 overflow-y-auto rounded-xl border border-[#262626] bg-[#0A0A0A] p-3 font-mono text-[11px] text-[#D4D4D8] whitespace-pre-wrap break-words">
                      {session.contract.sharedTypes}
                    </pre>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Legacy Smart Plan fallback (older sessions saved before 4-wave upgrade) */}
          {!session.contract && session.plan && (
            <section className="rounded-2xl border border-[#262626] bg-[#141414] p-5 space-y-3">
              <h2 className="text-sm font-semibold text-[#F5F5F5]">{session.plan.headline}</h2>
              <div className="space-y-2">
                {session.plan.items.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-start gap-3 rounded-xl border border-[#262626] bg-[#0F0F0F] px-3.5 py-2.5"
                  >
                    <span
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${
                        item.tier === 'core'
                          ? 'bg-[#D97757]/15 text-[#D97757]'
                          : 'bg-[#10B981]/15 text-[#10B981]'
                      }`}
                    >
                      <Check className="h-3 w-3" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-[#F5F5F5]">
                        {item.label}
                        <span className="ml-2 text-[10px] font-normal text-[#71717A]">
                          {item.tier === 'core' ? 'Core' : 'Smart Upgrade'}
                        </span>
                      </p>
                      {item.benefit && <p className="mt-0.5 text-[11px] text-[#A1A1AA]">{item.benefit}</p>}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Checked by 2nd AI Badge & Findings */}
          {(session.findings.length > 0 || session.distinctAuditorProvider || session.healedCount > 0) && (
            <section className="rounded-2xl border border-[#262626] bg-[#141414] p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-[#10B981]" />
                  <h2 className="text-xs font-semibold text-[#F5F5F5]">
                    {session.distinctAuditorProvider ? 'Checked by 2nd AI' : 'Quality Check Complete'}
                  </h2>
                </div>
                <span className="text-[11px] text-[#A1A1AA] tabular-nums">
                  {session.findings.length} finding{session.findings.length === 1 ? '' : 's'}
                  {session.healedCount > 0 ? ` · ${session.healedCount} auto-fixed` : ''}
                </span>
              </div>

              {session.findings.length > 0 && (
                <div className="space-y-1.5">
                  {session.findings.map((f) => (
                    <div
                      key={f.id}
                      className="flex items-start gap-2.5 rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-[11px]"
                    >
                      <span
                        className={`shrink-0 font-semibold uppercase text-[9px] mt-0.5 ${
                          f.severity === 'critical'
                            ? 'text-amber-400'
                            : f.severity === 'warning'
                              ? 'text-[#F59E0B]'
                              : 'text-[#10B981]'
                        }`}
                      >
                        {f.severity}
                      </span>
                      <div className="min-w-0">
                        <p className="text-[#E4E4E7]">{f.summary}</p>
                        {f.targetFile && <p className="text-[10px] text-[#71717A]">{f.targetFile}</p>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Collapsible Worker Lane Cards (Wave Engine) */}
          {hasWaveData && session.lanes.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-[#A1A1AA]">
                  Live Progress · {session.lanes.length} Lane{session.lanes.length === 1 ? '' : 's'}
                </h2>
                {session.totalTokens > 0 && (
                  <span className="text-[11px] text-[#71717A] tabular-nums">
                    {session.totalTokens.toLocaleString()} total tokens
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {session.lanes.map((lane) => {
                  const isOpen =
                    expandedLanes[lane.id] ??
                    (lane.status === 'error' || (session.lanes.length <= 4 && (lane.status === 'done' || lane.status === 'switched')));
                  const statusLabel =
                    lane.status === 'working'
                      ? 'Working…'
                      : lane.status === 'switched'
                        ? 'Auto-Switched'
                        : lane.status === 'done'
                          ? 'Done'
                          : lane.status === 'error'
                            ? 'Error'
                            : 'Waiting';

                  return (
                    <article
                      key={lane.id}
                      className={`rounded-2xl border bg-[#141414] overflow-hidden transition-all ${
                        lane.status === 'working' ? 'worker-active border-[#D97757]/50' : 'border-[#262626]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleLane(lane.id)}
                        className="w-full p-4 text-left space-y-2 cursor-pointer"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[10px] text-[#71717A]">
                              Wave {lane.wave} · {lane.roleLabel}
                            </p>
                            <p className="text-xs font-semibold text-[#F5F5F5] truncate">{lane.title}</p>
                          </div>
                          <span
                            className={`shrink-0 text-[10px] font-medium ${
                              lane.status === 'error'
                                ? 'text-amber-400'
                                : lane.status === 'switched'
                                  ? 'text-[#F59E0B]'
                                  : lane.status === 'done'
                                    ? 'text-[#10B981]'
                                    : 'text-[#A1A1AA]'
                            }`}
                          >
                            {statusLabel}
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-[#A1A1AA] gap-2">
                          <span className="truncate">
                            {lane.switchedFrom ? `${lane.switchedFrom} → ${lane.accountName}` : lane.accountName}
                          </span>
                          <span className="shrink-0 tabular-nums text-[#71717A]">
                            {lane.latencyMs !== null ? `${lane.latencyMs}ms` : ''}
                            {lane.totalTokens > 0 ? ` · ${lane.totalTokens} tok` : ''}
                            {lane.tokensPerSec !== null ? ` · ${lane.tokensPerSec} t/s` : ''}
                          </span>
                        </div>

                        <div className="h-1 w-full rounded-full bg-[#262626] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              lane.status === 'working'
                                ? 'stream-shimmer'
                                : lane.status === 'error'
                                  ? 'bg-amber-400'
                                  : lane.status === 'switched'
                                    ? 'bg-[#F59E0B]'
                                    : 'bg-[#10B981]'
                            }`}
                            style={{
                              width:
                                lane.status === 'done' || lane.status === 'switched' || lane.status === 'error'
                                  ? '100%'
                                  : lane.status === 'working'
                                    ? '66%'
                                    : '0%',
                            }}
                          />
                        </div>

                        <div className="flex items-center justify-end text-[#52525B]">
                          {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                        </div>
                      </button>

                      {isOpen && (lane.outputText || lane.errorMessage) && (
                        <div className="border-t border-[#262626] bg-[#0A0A0A] px-4 py-3 max-h-48 overflow-y-auto">
                          {lane.errorMessage ? (
                            <p className="text-[11px] text-amber-400 whitespace-pre-wrap break-words">
                              {lane.errorMessage}
                            </p>
                          ) : (
                            <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-[#D4D4D8]">
                              {lane.outputText}
                            </pre>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* Legacy 4-worker fallback for sessions saved prior to 4-wave upgrade */}
          {!hasWaveData && session.workers.length > 0 && (
            <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {session.workers.map((w) => {
                const role = WORKER_ROLE_LABELS[w.role];
                return (
                  <article key={w.id} className="rounded-2xl border border-[#262626] bg-[#141414] p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className={`text-xs font-semibold ${role.colorClass}`}>{role.name}</p>
                      <span className="text-[10px] text-[#A1A1AA]">{w.status}</span>
                    </div>
                    <p className="text-[11px] text-[#A1A1AA] truncate">{w.accountName}</p>
                  </article>
                );
              })}
            </section>
          )}

          {sessions.length > 1 && (
            <div className="pt-2 flex flex-wrap items-center gap-2 text-[11px] text-[#71717A]">
              <span>Earlier builds:</span>
              {sessions.slice(0, 5).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onSelectSession(s.id)}
                  className={`rounded-lg border px-2.5 py-1 transition-colors cursor-pointer ${
                    s.id === session.id
                      ? 'border-[#D97757]/50 bg-[#D97757]/10 text-[#F5F5F5]'
                      : 'border-[#262626] bg-[#141414] text-[#A1A1AA] hover:text-[#F5F5F5]'
                  }`}
                >
                  {s.prompt.slice(0, 24)}…
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
