import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Pause, Play, Plus, RefreshCw, Server, Trash2 } from 'lucide-react';
import {
  ConnectedAccount,
  computeAccountStats,
  computeRealPoolSummary,
  formatFriendlyClock,
  formatFriendlyCountdown,
} from '../../engine/quotaMath';

interface AccountsPowerViewProps {
  accounts: ConnectedAccount[];
  nowMs: number;
  autoSwitchThresholdPct: number;
  serverGeminiConfigured: boolean | null;
  onOpenAdd: () => void;
  onConnectBuiltInGemini: () => void;
  onToggleEnabled: (id: string) => void;
  onClearCooldown: (id: string) => void;
  onRemoveAccount: (id: string) => void;
}

export function AccountsPowerView({
  accounts,
  nowMs,
  autoSwitchThresholdPct,
  serverGeminiConfigured,
  onOpenAdd,
  onConnectBuiltInGemini,
  onToggleEnabled,
  onClearCooldown,
  onRemoveAccount,
}: AccountsPowerViewProps) {
  const [filter, setFilter] = useState<'all' | 'google' | 'groq' | 'other'>('all');

  const summary = useMemo(
    () => computeRealPoolSummary(accounts, nowMs, autoSwitchThresholdPct),
    [accounts, nowMs, autoSwitchThresholdPct]
  );

  const filtered = useMemo(() => {
    if (filter === 'all') return accounts;
    if (filter === 'google') return accounts.filter((a) => a.group === 'google');
    if (filter === 'groq') return accounts.filter((a) => a.group === 'groq');
    return accounts.filter((a) => a.group !== 'google' && a.group !== 'groq');
  }, [accounts, filter]);

  const chartData = useMemo(() => {
    const byGroup = new Map<string, { label: string; tokens: number; requests: number }>();
    for (const acc of accounts) {
      const st = computeAccountStats(acc, nowMs, autoSwitchThresholdPct);
      const cur = byGroup.get(acc.group) ?? { label: acc.groupLabel, tokens: 0, requests: 0 };
      cur.tokens += st.totalTokensUsed;
      cur.requests += st.totalRequests;
      byGroup.set(acc.group, cur);
    }
    return Array.from(byGroup.values());
  }, [accounts, nowMs, autoSwitchThresholdPct]);

  const hasBuiltIn = accounts.some((a) => a.isBuiltInServer);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F5F5F5]">Accounts &amp; Power</h1>
          <p className="mt-1 text-sm text-[#A1A1AA]">
            Every number below is measured strictly from real provider calls and response headers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {serverGeminiConfigured && !hasBuiltIn && (
            <button
              type="button"
              onClick={onConnectBuiltInGemini}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#D97757] px-3.5 py-2 text-xs font-semibold text-[#0A0A0A] hover:bg-[#E28567] transition-colors cursor-pointer"
            >
              <Server className="h-3.5 w-3.5" />
              Use Built-in Gemini
            </button>
          )}
          <button
            type="button"
            onClick={onOpenAdd}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#F5F5F5] px-3.5 py-2 text-xs font-semibold text-[#0A0A0A] hover:bg-white transition-colors cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Provider Account
          </button>
        </div>
      </div>

      {/* Real-State Summary Banner */}
      <div className="rounded-2xl border border-[#262626] bg-[#141414] p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium text-[#10B981]">
            {summary.readyCount > 0 ? 'Auto-Switch: Ready' : 'Waiting for first connection'}
          </p>
          <p className="text-xl font-semibold text-[#F5F5F5] leading-snug">
            {accounts.length === 0 ? (
              'No accounts connected yet — add your first provider key to start.'
            ) : summary.estimatedHoursLeft !== null ? (
              <>
                At your current pace, about{' '}
                <span className="text-[#D97757] tabular-nums">~{summary.estimatedHoursLeft} hours</span> left
              </>
            ) : (
              `${summary.readyCount} active account${summary.readyCount === 1 ? '' : 's'} ready for real calls`
            )}
          </p>
        </div>

        <div className="flex items-center gap-6 shrink-0 border-t md:border-t-0 md:border-l border-[#262626] pt-4 md:pt-0 md:pl-6">
          <div>
            <p className="text-[11px] text-[#71717A]">Calls Logged</p>
            <p className="text-lg font-semibold text-[#F5F5F5] tabular-nums">{summary.totalRequestsLogged}</p>
          </div>
          <div>
            <p className="text-[11px] text-[#71717A]">Tokens Used</p>
            <p className="text-lg font-semibold text-[#F5F5F5] tabular-nums">{summary.totalTokensLogged}</p>
          </div>
          <div>
            <p className="text-[11px] text-[#71717A]">Avg Response</p>
            <p className="text-lg font-semibold text-[#10B981] tabular-nums">
              {summary.avgLatencyMs !== null ? `${summary.avgLatencyMs}ms` : '—'}
            </p>
          </div>
        </div>
      </div>

      {/* Empty State when 0 Accounts */}
      {accounts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#262626] bg-[#0F0F0F] px-6 py-12 text-center space-y-3">
          <p className="text-sm font-medium text-[#F5F5F5]">Zero accounts saved</p>
          <p className="mx-auto max-w-md text-xs text-[#71717A]">
            Add Groq, OpenRouter, OpenAI, Anthropic, DeepSeek, Mistral, Ollama (local), or a custom HTTPS bridge. Every access key is encrypted locally on your device.
          </p>
        </div>
      ) : (
        <>
          {/* Real Measured Usage Chart */}
          <div className="rounded-2xl border border-[#262626] bg-[#141414] p-5 space-y-3">
            <div>
              <h2 className="text-sm font-semibold text-[#F5F5F5]">Measured Activity by Provider</h2>
              <p className="text-xs text-[#71717A]">
                {summary.totalRequestsLogged === 0
                  ? 'Zero requests logged yet — bars populate automatically from real responses.'
                  : 'Total completed calls recorded across your connected providers.'}
              </p>
            </div>
            <div className="h-[190px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <XAxis dataKey="label" stroke="#71717A" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis allowDecimals={false} stroke="#71717A" fontSize={11} tickLine={false} axisLine={false} />
                  <Tooltip
                    cursor={{ fill: '#1C1C1C' }}
                    contentStyle={{
                      backgroundColor: '#141414',
                      border: '1px solid #262626',
                      borderRadius: '10px',
                      color: '#F5F5F5',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="requests" name="Calls" fill="#D97757" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Filter Tabs */}
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['all', `All (${accounts.length})`],
                ['google', 'Google Gemini'],
                ['groq', 'Groq'],
                ['other', 'Other Providers'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  filter === id
                    ? 'border-[#F5F5F5] bg-[#F5F5F5] text-[#0A0A0A]'
                    : 'border-[#262626] bg-[#141414] text-[#A1A1AA] hover:text-[#F5F5F5]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Real Account Cards */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {filtered.map((acc) => {
              const st = computeAccountStats(acc, nowMs, autoSwitchThresholdPct);
              const badgeColor =
                st.effectiveStatus === 'cooling' || st.effectiveStatus === 'error'
                  ? 'text-amber-400'
                  : st.effectiveStatus === 'not-connected'
                    ? 'text-[#71717A]'
                    : st.effectiveStatus === 'switching-soon'
                      ? 'text-[#F59E0B]'
                      : 'text-[#10B981]';
              const badgeLabel =
                st.effectiveStatus === 'cooling'
                  ? 'Resting (429)'
                  : st.effectiveStatus === 'error'
                    ? 'Check key'
                    : st.effectiveStatus === 'not-connected'
                      ? 'Paused'
                      : st.effectiveStatus === 'switching-soon'
                        ? 'Near limit'
                        : 'Ready';

              const windows = [
                { label: '5-Hour Window', data: st.w5h },
                { label: '8-Hour Window', data: st.w8h },
                { label: 'Daily Window', data: st.wDaily },
                { label: 'Weekly Window', data: st.wWeekly },
              ];

              return (
                <article
                  key={acc.id}
                  className="rounded-2xl border border-[#262626] bg-[#141414] p-4 space-y-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#F5F5F5]">{acc.name}</p>
                      <p className="truncate text-[11px] text-[#71717A]">
                        {acc.groupLabel} · {acc.model}
                      </p>
                    </div>
                    <span className={`shrink-0 text-[11px] font-medium ${badgeColor}`}>{badgeLabel}</span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    {windows.map((w) => {
                      const pctLeft = w.data.remainingPct;
                      const barPct = pctLeft !== null ? pctLeft : 0;
                      const barColor =
                        pctLeft === null ? '#3F3F46' : pctLeft <= 20 ? '#F59E0B' : '#10B981';
                      return (
                        <div key={w.label} className="space-y-1">
                          <div className="flex items-center justify-between text-[10px]">
                            <span className="text-[#A1A1AA]">{w.label}</span>
                            <span className="tabular-nums text-[#F5F5F5]">
                              {pctLeft !== null ? `${pctLeft}% left` : `${w.data.usedTokens} tok`}
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-[#262626] overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{ width: `${barPct}%`, backgroundColor: barColor }}
                            />
                          </div>
                          <p className="text-[10px] text-[#71717A] tabular-nums">
                            {w.data.resetInMs > 0
                              ? `Resets in ${formatFriendlyCountdown(w.data.resetInMs)} · ${formatFriendlyClock(w.data.resetAtMs)}`
                              : 'No active window'}
                          </p>
                        </div>
                      );
                    })}
                  </div>

                  {acc.rateLimitHeaders && (
                    <p className="rounded-lg bg-[#0A0A0A] px-2.5 py-1.5 text-[10px] text-[#A1A1AA] tabular-nums">
                      Server reported: {acc.rateLimitHeaders.remainingRequests ?? '—'} calls left ·{' '}
                      {acc.rateLimitHeaders.remainingTokens ?? '—'} tokens left
                    </p>
                  )}

                  {acc.lastError && (
                    <p className="text-[11px] text-amber-400 break-words">{acc.lastError}</p>
                  )}

                  <div className="flex items-center justify-between gap-2 border-t border-[#262626] pt-2.5 text-[11px]">
                    <span className="text-[#71717A] tabular-nums">
                      {st.totalRequests} calls · {st.avgLatencyMs !== null ? `${st.avgLatencyMs}ms avg` : 'Not called yet'}
                    </span>

                    <div className="flex items-center gap-1.5">
                      {st.effectiveStatus === 'cooling' && (
                        <button
                          type="button"
                          onClick={() => onClearCooldown(acc.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#262626] bg-[#1C1C1C] px-2 py-1 text-[10px] text-[#F5F5F5] cursor-pointer"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Clear
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onToggleEnabled(acc.id)}
                        aria-label={acc.enabled ? `Pause ${acc.name}` : `Resume ${acc.name}`}
                        className="rounded-lg border border-[#262626] bg-[#1C1C1C] p-1 text-[#A1A1AA] hover:text-[#F5F5F5] cursor-pointer"
                      >
                        {acc.enabled ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveAccount(acc.id)}
                        aria-label={`Remove ${acc.name}`}
                        className="rounded-lg border border-[#262626] bg-[#1C1C1C] p-1 text-[#A1A1AA] hover:text-amber-400 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
