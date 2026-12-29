import { useState } from 'react';
import { Activity, Check, CheckCircle2, Copy, RotateCcw, ShieldCheck, Trash2, XCircle, Zap } from 'lucide-react';
import { runDlpFirewall } from '../../engine/securityFirewall';
import { BuildSession, HealthCheckItem, SafeActionPrompt } from '../../store/superAgentStore';
import {
  ANTIGRAVITY_LOCAL_CALLBACK,
  ANTIGRAVITY_URI_CALLBACK,
  getWebOAuthCallbackUrl,
} from '../../auth/oauthRedirectManager';

interface SafetySpeedViewProps {
  privacyShield: boolean;
  askBeforeCommands: boolean;
  autoSwitchThresholdPct: number;
  hyperSpeedMode: boolean;
  googleOAuthClientId: string;
  appUrl: string | null;
  pendingActions: SafeActionPrompt[];
  sessions: BuildSession[];
  onSetPrivacyShield: (on: boolean) => void;
  onSetAskBeforeCommands: (on: boolean) => void;
  onSetAutoSwitchThreshold: (pct: number) => void;
  onSetHyperSpeedMode: (on: boolean) => void;
  onSetGoogleOAuthClientId: (clientId: string) => void;
  onResolveAction: (id: string, decision: 'allowed' | 'skipped') => void;
  onUndoSession: (id: string) => void;
  onRunSelfTest: () => Promise<HealthCheckItem[]>;
  onClearAllData: () => void;
}

export function SafetySpeedView({
  privacyShield,
  askBeforeCommands,
  autoSwitchThresholdPct,
  hyperSpeedMode,
  googleOAuthClientId,
  appUrl,
  pendingActions,
  sessions,
  onSetPrivacyShield,
  onSetAskBeforeCommands,
  onSetAutoSwitchThreshold,
  onSetHyperSpeedMode,
  onSetGoogleOAuthClientId,
  onResolveAction,
  onUndoSession,
  onRunSelfTest,
  onClearAllData,
}: SafetySpeedViewProps) {
  const [sample, setSample] = useState('');
  const [testResults, setTestResults] = useState<HealthCheckItem[] | null>(null);
  const [runningChecks, setRunningChecks] = useState(false);
  const [clientDraft, setClientDraft] = useState(googleOAuthClientId);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const webCallbackUrl = getWebOAuthCallbackUrl(appUrl || undefined);
  const copyText = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  const preview = runDlpFirewall(sample, privacyShield);

  const handleRunHealth = async () => {
    setRunningChecks(true);
    const out = await onRunSelfTest();
    setTestResults(out);
    setRunningChecks(false);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F5F5F5]">Safety &amp; Setup</h1>
          <p className="mt-1 text-sm text-[#A1A1AA]">
            One-time Google Sign-In setup, simple privacy switches, and live system checks.
          </p>
        </div>

        <button
          type="button"
          data-testid="run-self-test"
          onClick={handleRunHealth}
          disabled={runningChecks}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#D97757] px-4 py-2 text-xs font-semibold text-[#0A0A0A] hover:bg-[#E28567] disabled:opacity-60 transition-colors shrink-0 self-start sm:self-auto cursor-pointer"
        >
          <Activity className="h-3.5 w-3.5" />
          {runningChecks ? 'Running Checks…' : 'Run Health Checks'}
        </button>
      </div>

      {/* Real System Health & Self-Test Panel */}
      {testResults && (
        <section
          data-testid="self-test-results"
          className="rounded-2xl border border-[#262626] bg-[#141414] p-5 space-y-3 claude-slide-up"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#F5F5F5]">Live Self-Test Results</h2>
            <span className="text-[11px] text-[#A1A1AA] tabular-nums">
              {testResults.filter((r) => r.ok).length}/{testResults.length} passed
            </span>
          </div>
          <div className="space-y-2">
            {testResults.map((r) => (
              <div
                key={r.id}
                data-testid={`self-test-item-${r.id}`}
                data-ok={String(r.ok)}
                className="flex items-start justify-between gap-3 rounded-xl border border-[#262626] bg-[#0A0A0A] px-3.5 py-2.5"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {r.ok ? (
                    <CheckCircle2 className="h-4 w-4 text-[#10B981] shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#F5F5F5]">{r.label}</p>
                    <p className="text-[11px] text-[#A1A1AA]">{r.detail}</p>
                  </div>
                </div>
                <span className="shrink-0 text-[10px] text-[#71717A] tabular-nums">{r.durationMs}ms</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* One-Time Google Sign-In Setup Helper */}
      <section className="rounded-2xl border border-[#262626] bg-[#141414] p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-[#F5F5F5]">Setup Google Sign-In (One-Time)</h2>
          <p className="mt-0.5 text-xs text-[#A1A1AA]">
            Paste your Google Sign-In Client ID once to unlock the 1-click Google Account Chooser for linking Gmail #1–#10.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            data-testid="google-client-id-input"
            value={clientDraft}
            onChange={(e) => setClientDraft(e.target.value)}
            placeholder="1234567890-abcdef.apps.googleusercontent.com"
            aria-label="Google OAuth Client ID"
            className="flex-1 rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-xs text-[#F5F5F5] placeholder:text-[#52525B] focus:border-[#D97757]/60 focus:outline-none"
          />
          <button
            type="button"
            data-testid="google-client-id-save"
            onClick={() => onSetGoogleOAuthClientId(clientDraft)}
            className="shrink-0 rounded-xl bg-[#D97757] px-4 py-2 text-xs font-semibold text-[#0A0A0A] hover:bg-[#E28567] cursor-pointer"
          >
            Save Client ID
          </button>
        </div>

        <div className="space-y-2">
          <p className="text-[11px] font-medium text-[#A1A1AA]">Callback URLs to register in Google Cloud Console:</p>
          {(
            [
              ['web', 'Web App Callback', webCallbackUrl],
              ['ide', 'Antigravity IDE Callback', ANTIGRAVITY_URI_CALLBACK],
              ['local', 'Local Extension Callback', ANTIGRAVITY_LOCAL_CALLBACK],
            ] as const
          ).map(([id, label, value]) => (
            <div
              key={id}
              data-testid={`callback-url-${id}`}
              className="flex items-center justify-between gap-2 rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2"
            >
              <div className="min-w-0">
                <p className="text-[10px] text-[#71717A]">{label}</p>
                <p className="truncate font-mono text-[11px] text-[#D4D4D8]">{value}</p>
              </div>
              <button
                type="button"
                onClick={() => copyText(id, value)}
                aria-label={`Copy ${label}`}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#262626] bg-[#1C1C1C] px-2 py-1 text-[10px] text-[#A1A1AA] hover:text-[#F5F5F5] cursor-pointer"
              >
                {copiedId === id ? <Check className="h-3 w-3 text-[#10B981]" /> : <Copy className="h-3 w-3" />}
                {copiedId === id ? 'Copied' : 'Copy'}
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Friendly Core Switches */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-4 rounded-2xl border border-[#262626] bg-[#141414] p-4">
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-[#F5F5F5]">Privacy Shield</p>
            <p className="text-xs text-[#A1A1AA]">
              Automatically hides passwords, keys, and tokens before any prompt is sent out.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            data-testid="toggle-privacy-shield"
            aria-checked={privacyShield}
            onClick={() => onSetPrivacyShield(!privacyShield)}
            className={`shrink-0 rounded-xl border px-3 py-1.5 text-xs font-semibold cursor-pointer ${
              privacyShield
                ? 'border-[#10B981]/40 bg-[#10B981]/15 text-[#10B981]'
                : 'border-[#262626] bg-[#1C1C1C] text-[#A1A1AA]'
            }`}
          >
            {privacyShield ? 'On' : 'Off'}
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 rounded-2xl border border-[#262626] bg-[#141414] p-4">
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-[#F5F5F5]">Ask Before Running Commands</p>
            <p className="text-xs text-[#A1A1AA]">
              Pauses before running terminal commands or deleting files inside the IDE extension.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            data-testid="toggle-ask-commands"
            aria-checked={askBeforeCommands}
            onClick={() => onSetAskBeforeCommands(!askBeforeCommands)}
            className={`shrink-0 rounded-xl border px-3 py-1.5 text-xs font-semibold cursor-pointer ${
              askBeforeCommands
                ? 'border-[#10B981]/40 bg-[#10B981]/15 text-[#10B981]'
                : 'border-[#262626] bg-[#1C1C1C] text-[#A1A1AA]'
            }`}
          >
            {askBeforeCommands ? 'On' : 'Off'}
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 rounded-2xl border border-[#262626] bg-[#141414] p-4">
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-[#F5F5F5]">Parallel Build Mode</p>
            <p className="text-xs text-[#A1A1AA]">
              Splits work across up to 15 side-by-side lanes using a shared plan and 2nd-AI check.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            data-testid="toggle-parallel-mode"
            aria-checked={hyperSpeedMode}
            onClick={() => onSetHyperSpeedMode(!hyperSpeedMode)}
            className={`shrink-0 rounded-xl border px-3 py-1.5 text-xs font-semibold cursor-pointer ${
              hyperSpeedMode
                ? 'border-[#D97757]/50 bg-[#D97757]/15 text-[#D97757]'
                : 'border-[#262626] bg-[#1C1C1C] text-[#A1A1AA]'
            }`}
          >
            {hyperSpeedMode ? 'On' : 'Off'}
          </button>
        </div>

        <div className="rounded-2xl border border-[#262626] bg-[#141414] p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-semibold text-[#F5F5F5]">Auto-Switch Limit</p>
              <p className="text-xs text-[#A1A1AA]">
                Moves to your next healthy account before reaching a limit (default 85%).
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-sm font-semibold text-[#D97757] tabular-nums">
              <Zap className="h-3.5 w-3.5" />
              {autoSwitchThresholdPct}%
            </span>
          </div>
          <input
            type="range"
            data-testid="autoswitch-threshold-slider"
            min={50}
            max={99}
            value={autoSwitchThresholdPct}
            aria-label="Auto-Switch Limit percentage"
            onChange={(e) => onSetAutoSwitchThreshold(Number(e.target.value))}
            className="w-full accent-[#D97757] cursor-pointer"
          />
        </div>
      </div>

      {/* Waiting Confirmations (only shown when real actions are pending) */}
      {pendingActions.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-[#F5F5F5]">Waiting for Your Okay</h2>
          <div className="space-y-2.5">
            {pendingActions.map((act) => (
              <div
                key={act.id}
                className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-[#262626] bg-[#141414] p-4"
              >
                <div className="space-y-0.5">
                  <p className="text-sm font-medium text-[#F5F5F5]">{act.title}</p>
                  <p className="text-xs text-[#A1A1AA]">{act.detail}</p>
                </div>
                {act.status === 'waiting' ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onResolveAction(act.id, 'allowed')}
                      className="rounded-lg bg-[#10B981] px-3 py-1.5 text-xs font-semibold text-[#0A0A0A] cursor-pointer"
                    >
                      Allow Once
                    </button>
                    <button
                      type="button"
                      onClick={() => onResolveAction(act.id, 'skipped')}
                      className="rounded-lg border border-[#262626] bg-[#1C1C1C] px-3 py-1.5 text-xs text-[#A1A1AA] cursor-pointer"
                    >
                      Skip
                    </button>
                  </div>
                ) : (
                  <span className="text-xs font-medium text-[#10B981]">
                    {act.status === 'allowed' ? 'Allowed' : 'Skipped'}
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Interactive Privacy Shield Tester */}
      <section className="rounded-2xl border border-[#262626] bg-[#141414] p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#F5F5F5]">
            <ShieldCheck className="h-4 w-4 text-[#10B981]" />
            Test Privacy Shield
          </p>
          <span className="text-[11px] text-[#10B981] tabular-nums">
            {preview.totalRedacted} hidden
          </span>
        </div>
        <input
          type="text"
          value={sample}
          onChange={(e) => setSample(e.target.value)}
          placeholder="Type or paste a sample key or password to see it masked…"
          aria-label="Test text for Privacy Shield"
          className="w-full rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-xs text-[#F5F5F5] placeholder:text-[#71717A] focus:border-[#10B981]/50 focus:outline-none"
        />
        {sample && (
          <div className="rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-[11px] font-mono text-[#A1A1AA] whitespace-pre-wrap break-all">
            {preview.sanitizedText}
          </div>
        )}
      </section>

      {/* Undo Checkpoints & Wipe Data */}
      <section className="rounded-2xl border border-[#262626] bg-[#141414] p-5 space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#F5F5F5]">Saved Undo Points &amp; Local Storage</h2>
            <p className="text-xs text-[#71717A]">
              {sessions.length} saved build{sessions.length === 1 ? '' : 's'} on this device.
            </p>
          </div>
          <button
            type="button"
            onClick={onClearAllData}
            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/15 cursor-pointer self-start sm:self-auto"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Erase All Local Data
          </button>
        </div>

        {sessions.slice(0, 4).map((sess) => (
          <div
            key={sess.id}
            className="flex items-center justify-between gap-3 rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2"
          >
            <span className="truncate text-xs text-[#D4D4D8]">{sess.prompt}</span>
            <button
              type="button"
              onClick={() => onUndoSession(sess.id)}
              disabled={sess.undone}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#262626] bg-[#1C1C1C] px-2.5 py-1 text-[11px] text-[#A1A1AA] hover:text-[#F5F5F5] disabled:opacity-40 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              {sess.undone ? 'Undone' : 'Undo Step'}
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}
