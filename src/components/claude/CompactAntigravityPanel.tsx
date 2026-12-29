import { FormEvent, useState } from 'react';
import { Maximize2, Send, ShieldCheck } from 'lucide-react';
import { ConnectedAccount, computeAccountStats, computeRealPoolSummary } from '../../engine/quotaMath';
import { BuildSession } from '../../store/superAgentStore';

interface CompactAntigravityPanelProps {
  accounts: ConnectedAccount[];
  nowMs: number;
  autoSwitchThresholdPct: number;
  latestSession: BuildSession | null;
  privacyShield: boolean;
  onStartBuild: (prompt: string) => void;
  onExpand: () => void;
}

export function CompactAntigravityPanel({
  accounts,
  nowMs,
  autoSwitchThresholdPct,
  latestSession,
  privacyShield,
  onStartBuild,
  onExpand,
}: CompactAntigravityPanelProps) {
  const [text, setText] = useState('');
  const summary = computeRealPoolSummary(accounts, nowMs, autoSwitchThresholdPct);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    onStartBuild(text.trim());
    setText('');
  };

  return (
    <div className="mx-auto w-full max-w-[360px] rounded-2xl border border-[#262626] bg-[#141414] overflow-hidden flex flex-col">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[#262626] bg-[#0F0F0F]">
        <div>
          <p className="text-xs font-semibold text-[#F5F5F5]">QuantaPool Sidebar</p>
          <p className="text-[10px] text-[#10B981] inline-flex items-center gap-1">
            <ShieldCheck className="h-3 w-3" />
            {privacyShield ? 'Privacy Shield: On' : 'Privacy Shield: Off'}
          </p>
        </div>
        <button
          type="button"
          onClick={onExpand}
          aria-label="Expand full workspace"
          className="rounded-lg border border-[#262626] bg-[#1C1C1C] p-1.5 text-[#A1A1AA] hover:text-[#F5F5F5] cursor-pointer"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="p-4 space-y-4">
        <div className="rounded-xl border border-[#262626] bg-[#0A0A0A] p-3" aria-live="polite">
          <p className="text-[11px] text-[#A1A1AA]">Connected accounts</p>
          <p className="mt-0.5 text-lg font-semibold text-[#F5F5F5] tabular-nums">
            {summary.readyCount} ready
          </p>
          <p className="text-[11px] text-[#9A9AA3] tabular-nums">
            {summary.totalRequestsLogged} calls · {summary.avgLatencyMs !== null ? `${summary.avgLatencyMs}ms avg` : 'Not measured yet'}
          </p>
        </div>

        <div className="space-y-1.5">
          <p className="text-[11px] font-medium text-[#A1A1AA]">Accounts</p>
          {accounts.length === 0 ? (
            <p className="rounded-lg bg-[#0A0A0A] px-3 py-3 text-[11px] text-[#71717A]">
              No accounts connected yet.
            </p>
          ) : (
            accounts.slice(0, 5).map((a) => {
              const st = computeAccountStats(a, nowMs, autoSwitchThresholdPct);
              const tone =
                st.effectiveStatus === 'cooling' || st.effectiveStatus === 'error'
                  ? 'text-[#71717A]'
                  : st.effectiveStatus === 'switching-soon'
                    ? 'text-[#F59E0B]'
                    : 'text-[#10B981]';
              return (
                <div
                  key={a.id}
                  className="flex items-center justify-between rounded-lg bg-[#0A0A0A] px-3 py-2 text-xs"
                >
                  <span className="truncate text-[#F5F5F5]">{a.name}</span>
                  <span className={`shrink-0 text-[11px] tabular-nums ${tone}`}>
                    {st.bindingUsedPct !== null ? `${Math.round(100 - st.bindingUsedPct)}% left` : 'Ready'}
                  </span>
                </div>
              );
            })
          )}
        </div>

        {latestSession && (
          <div className="rounded-xl border border-[#262626] bg-[#0A0A0A] p-3 space-y-1">
            <p className="text-[10px] text-[#D97757] font-medium">Latest Build</p>
            <p className="text-xs text-[#F5F5F5] line-clamp-2">{latestSession.prompt}</p>
            <p className="text-[10px] text-[#A1A1AA]">{latestSession.phaseLabel}</p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex gap-2">
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="Describe what to build"
            placeholder={accounts.length === 0 ? 'Connect an account first…' : 'Ask your agents to build…'}
            disabled={accounts.length === 0}
            className="flex-1 rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-xs text-[#F5F5F5] placeholder:text-[#9A9AA3] focus:border-[#D97757]/60 focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={accounts.length === 0}
            aria-label="Send prompt"
            className="rounded-xl bg-[#D97757] p-2 text-[#0A0A0A] hover:bg-[#E28567] disabled:opacity-40 cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        </form>
      </div>
    </div>
  );
}
