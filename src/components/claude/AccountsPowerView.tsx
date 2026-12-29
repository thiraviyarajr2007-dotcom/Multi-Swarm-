import { Suspense, lazy, useMemo, useState } from 'react';
import { Pause, Play, Plus, RefreshCw, Server, Trash2 } from 'lucide-react';

const QuotaCharts = lazy(() => import('./QuotaCharts'));
import {
  ConnectedAccount,
  ProviderGroupId,
  computeAccountStats,
  computeRealPoolSummary,
  formatFriendlyClock,
  formatFriendlyCountdown,
} from '../../engine/quotaMath';
import { PROVIDER_CONSOLE_CATALOG } from '../../auth/providerVerifier';
import { ApiKeyGatewaySection } from './ApiKeyGatewaySection';
import {
  CreateGatewayKeyInput,
  CreatedGatewayKeyResult,
  GatewayKeyRecord,
} from '../../../gateway/keyManager';
import { GatewayHealthStatus } from '../../store/superAgentStore';

interface AccountsPowerViewProps {
  accounts: ConnectedAccount[];
  nowMs: number;
  autoSwitchThresholdPct: number;
  serverGeminiConfigured: boolean | null;
  onOpenAdd: () => void;
  onOpenAddProvider: (group: ProviderGroupId) => void;
  onConnectBuiltInGemini: () => void;
  onRefreshAccount: (id: string) => Promise<{ ok: boolean; error?: string }>;
  onToggleEnabled: (id: string) => void;
  onClearCooldown: (id: string) => void;
  onRemoveAccount: (id: string) => void;
  gatewayKeys: GatewayKeyRecord[];
  gatewayEndpoint: string;
  gatewayStatus: GatewayHealthStatus;
  onCreateGatewayKey: (input: CreateGatewayKeyInput) => Promise<CreatedGatewayKeyResult>;
  onToggleGatewayKeyPause: (id: string) => void;
  onRotateGatewayKey: (id: string) => Promise<{ newRecord: GatewayKeyRecord; plaintextKey: string } | null>;
  onRevokeGatewayKey: (id: string) => void;
  onDeleteGatewayKey: (id: string) => void;
  onSetGatewayEndpoint: (url: string) => void;
  onCheckLocalGateway: () => Promise<void>;
}

export function AccountsPowerView({
  accounts,
  nowMs,
  autoSwitchThresholdPct,
  serverGeminiConfigured,
  onOpenAdd,
  onOpenAddProvider,
  onConnectBuiltInGemini,
  onRefreshAccount,
  onToggleEnabled,
  onClearCooldown,
  onRemoveAccount,
  gatewayKeys,
  gatewayEndpoint,
  gatewayStatus,
  onCreateGatewayKey,
  onToggleGatewayKeyPause,
  onRotateGatewayKey,
  onRevokeGatewayKey,
  onDeleteGatewayKey,
  onSetGatewayEndpoint,
  onCheckLocalGateway,
}: AccountsPowerViewProps) {
  const [filter, setFilter] = useState<'all' | 'google' | 'groq' | 'other'>('all');
  const [refreshingId, setRefreshingId] = useState<string | null>(null);

  const summary = useMemo(
    () => computeRealPoolSummary(accounts, nowMs, autoSwitchThresholdPct),
    [accounts, nowMs, autoSwitchThresholdPct]
  );

  const totalCreditsUsd = useMemo(() => {
    const vals = accounts
      .map((a) => a.creditsRemainingUsd)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (vals.length === 0) return null;
    return Math.round(vals.reduce((s, n) => s + n, 0) * 100) / 100;
  }, [accounts]);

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

  const handleRefresh = async (id: string) => {
    setRefreshingId(id);
    await onRefreshAccount(id);
    setRefreshingId(null);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F5F5F5]">Accounts &amp; Power</h1>
          <p className="mt-1 text-sm text-[#A1A1AA]">
            Link multiple accounts per provider. Every usage count, credit balance, and reset timer comes strictly from real calls.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {serverGeminiConfigured && !hasBuiltIn && (
            <button
              type="button"
              data-testid="connect-builtin-gemini-btn"
              onClick={onConnectBuiltInGemini}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#D97757] px-3.5 py-2 text-xs font-semibold text-[#0A0A0A] hover:bg-[#E28567] transition-colors cursor-pointer"
            >
              <Server className="h-3.5 w-3.5" />
              Use Built-in Gemini
            </button>
          )}
          <button
            type="button"
            data-testid="open-add-account-btn"
            onClick={onOpenAdd}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#F5F5F5] px-3.5 py-2 text-xs font-semibold text-[#0A0A0A] hover:bg-white transition-colors cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Another Account
          </button>
        </div>
      </div>

      {/* Real-State Power & Credits Banner */}
      <div
        data-testid="accounts-summary-banner"
        className="rounded-2xl border border-[#262626] bg-[#141414] p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between"
      >
        <div className="space-y-1">
          <p className="text-xs font-medium text-[#10B981]">
            {summary.readyCount > 0 ? 'Auto-Switch Ready' : 'Waiting for first connection'}
          </p>
          <p className="text-xl font-semibold text-[#F5F5F5] leading-snug">
            {accounts.length === 0 ? (
              'No accounts connected yet — pick a provider below to start.'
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

        <div className="flex flex-wrap items-center gap-5 shrink-0 border-t md:border-t-0 md:border-l border-[#262626] pt-4 md:pt-0 md:pl-6">
          <div>
            <p className="text-[11px] text-[#9A9AA3]">Calls Logged</p>
            <p className="text-lg font-semibold text-[#F5F5F5] tabular-nums">{summary.totalRequestsLogged}</p>
          </div>
          <div>
            <p className="text-[11px] text-[#9A9AA3]">Tokens Used</p>
            <p className="text-lg font-semibold text-[#F5F5F5] tabular-nums">{summary.totalTokensLogged}</p>
          </div>
          <div>
            <p className="text-[11px] text-[#9A9AA3]">Credits Left</p>
            <p className="text-lg font-semibold text-[#10B981] tabular-nums">
              {totalCreditsUsd !== null ? `$${totalCreditsUsd.toFixed(2)}` : '—'}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-[#9A9AA3]">Avg Response</p>
            <p className="text-lg font-semibold text-[#F5F5F5] tabular-nums">
              {summary.avgLatencyMs !== null ? `${summary.avgLatencyMs}ms` : '—'}
            </p>
          </div>
        </div>
      </div>

      {/* 1-Click Provider Connection Grid */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#F5F5F5]">Connect Providers</h2>
          <span className="text-[11px] text-[#71717A]">Unlimited accounts per provider</span>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {PROVIDER_CONSOLE_CATALOG.map((prov) => {
            const count = accounts.filter((a) => a.group === prov.group).length;
            return (
              <button
                key={prov.group}
                type="button"
                data-testid={`connect-${prov.group}`}
                onClick={() => onOpenAddProvider(prov.group)}
                className="flex flex-col items-start rounded-2xl border border-[#262626] bg-[#141414] p-4 text-left hover:border-[#D97757]/50 transition-colors cursor-pointer space-y-1.5"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[#F5F5F5]">{prov.label}</span>
                  <span className="text-[10px] font-medium text-[#10B981] tabular-nums">
                    {count > 0
                      ? `${count} linked`
                      : prov.mode === 'oauth'
                        ? '1-Click'
                        : prov.isLocal
                          ? 'Local'
                          : prov.mode === 'local-bridge'
                            ? 'Bridge'
                            : 'Key'}
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed text-[#A1A1AA]">{prov.description}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Connected Account Cards & Chart */}
      {accounts.length > 0 && (
        <>
          <div className="rounded-2xl border border-[#262626] bg-[#141414] p-5 space-y-3">
            <div>
              <h2 className="text-sm font-semibold text-[#F5F5F5]">Measured Activity by Provider</h2>
              <p className="text-xs text-[#71717A]">
                {summary.totalRequestsLogged === 0
                  ? 'Zero requests logged yet — bars populate automatically from real responses.'
                  : 'Total completed calls recorded across your connected providers.'}
              </p>
            </div>
            <Suspense
              fallback={
                <div className="h-[180px] w-full rounded-xl border border-[#262626] bg-[#0F0F0F]" aria-busy="true" />
              }
            >
              <QuotaCharts chartData={chartData} />
            </Suspense>
          </div>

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
                        {acc.emailOrHint && acc.emailOrHint !== acc.groupLabel ? ` · ${acc.emailOrHint}` : ''}
                      </p>
                    </div>
                    <span className={`shrink-0 text-[11px] font-medium ${badgeColor}`}>{badgeLabel}</span>
                  </div>

                  {acc.creditsRemainingUsd !== null && acc.creditsRemainingUsd !== undefined && (
                    <div className="rounded-lg bg-[#10B981]/10 border border-[#10B981]/25 px-3 py-1.5 text-[11px] text-[#10B981] tabular-nums">
                      Live credits left: ${acc.creditsRemainingUsd.toFixed(2)}
                      {acc.creditsUsageUsd !== null && acc.creditsUsageUsd !== undefined
                        ? ` · Used: $${acc.creditsUsageUsd.toFixed(2)}`
                        : ''}
                    </div>
                  )}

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
                      {st.totalRequests} calls · {st.avgLatencyMs !== null ? `${st.avgLatencyMs}ms avg` : acc.lastLatencyMs !== null ? `${acc.lastLatencyMs}ms ping` : 'Not called yet'}
                    </span>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleRefresh(acc.id)}
                        disabled={refreshingId === acc.id}
                        aria-label={`Verify ${acc.name}`}
                        title="Check live health & credits"
                        className="inline-flex items-center gap-1 rounded-lg border border-[#262626] bg-[#1C1C1C] px-2 py-1 text-[10px] text-[#F5F5F5] disabled:opacity-50 cursor-pointer"
                      >
                        <RefreshCw className={`h-3 w-3 ${refreshingId === acc.id ? 'animate-spin' : ''}`} />
                        Check
                      </button>
                      {st.effectiveStatus === 'cooling' && (
                        <button
                          type="button"
                          onClick={() => onClearCooldown(acc.id)}
                          className="rounded-lg border border-[#262626] bg-[#1C1C1C] px-2 py-1 text-[10px] text-[#F5F5F5] cursor-pointer"
                        >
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

      <ApiKeyGatewaySection
        accounts={accounts}
        autoSwitchThresholdPct={autoSwitchThresholdPct}
        gatewayKeys={gatewayKeys}
        gatewayEndpoint={gatewayEndpoint}
        gatewayStatus={gatewayStatus}
        onCreateKey={onCreateGatewayKey}
        onTogglePause={onToggleGatewayKeyPause}
        onRotateKey={onRotateGatewayKey}
        onRevokeKey={onRevokeGatewayKey}
        onDeleteKey={onDeleteGatewayKey}
        onSetEndpoint={onSetGatewayEndpoint}
        onCheckHealth={onCheckLocalGateway}
      />
    </div>
  );
}
