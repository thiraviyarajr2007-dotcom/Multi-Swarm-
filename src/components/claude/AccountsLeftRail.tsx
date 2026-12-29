import { memo, useMemo, useState } from 'react';
import { Pin, Plus, Search, Server } from 'lucide-react';
import { ConnectedAccount, computeAccountStats } from '../../engine/quotaMath';

interface AccountsLeftRailProps {
  accounts: ConnectedAccount[];
  nowMs: number;
  autoSwitchThresholdPct: number;
  serverGeminiConfigured: boolean | null;
  onOpenAdd: () => void;
  onConnectBuiltInGemini: () => void;
  onSelectGroup: () => void;
  onTogglePin: (id: string) => void;
}

const AccountRailRow = memo(function AccountRailRow({
  account,
  nowMs,
  autoSwitchThresholdPct,
  onSelect,
  onTogglePin,
}: {
  account: ConnectedAccount;
  nowMs: number;
  autoSwitchThresholdPct: number;
  onSelect: () => void;
  onTogglePin: (id: string) => void;
}) {
  const stats = computeAccountStats(account, nowMs, autoSwitchThresholdPct);
  const status = stats.effectiveStatus;
  const ringPct = stats.bindingUsedPct !== null ? Math.max(0, Math.round(100 - stats.bindingUsedPct)) : null;

  const ringColor =
    status === 'cooling' || status === 'error'
      ? '#71717A'
      : status === 'switching-soon'
        ? '#F59E0B'
        : '#10B981';

  const statusLabel =
    status === 'cooling'
      ? 'Resting'
      : status === 'error'
        ? 'Check key'
        : status === 'switching-soon'
          ? 'Near limit'
          : status === 'not-connected'
            ? 'Paused'
            : 'Ready';

  const radius = 12;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = ringPct !== null ? circumference * (1 - ringPct / 100) : 0;

  return (
    <div className="group flex items-center gap-2 rounded-xl px-2 py-2 hover:bg-[#141414] transition-colors">
      <button
        type="button"
        onClick={onSelect}
        className="flex flex-1 items-center gap-2.5 min-w-0 text-left cursor-pointer"
      >
        <div className="relative h-7 w-7 shrink-0">
          <svg className="h-7 w-7 -rotate-90" viewBox="0 0 28 28" aria-hidden="true">
            <circle cx="14" cy="14" r={radius} fill="none" stroke="#262626" strokeWidth="2.5" />
            <circle
              cx="14"
              cy="14"
              r={radius}
              fill="none"
              stroke={ringColor}
              strokeWidth="2.5"
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
              strokeLinecap="round"
            />
          </svg>
          <span className="absolute inset-0 flex items-center justify-center text-[9px] font-semibold tabular-nums text-[#F5F5F5]">
            {ringPct !== null ? ringPct : '—'}
          </span>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1.5">
            <span className="truncate text-xs font-medium text-[#F5F5F5]">{account.name}</span>
            <span
              className="shrink-0 text-[10px] font-medium"
              style={{ color: status === 'not-connected' ? '#71717A' : ringColor }}
            >
              {statusLabel}
            </span>
          </div>
          <p className="truncate text-[10px] text-[#71717A]">
            {account.groupLabel} · {stats.avgLatencyMs !== null ? `${stats.avgLatencyMs}ms` : 'No calls yet'}
          </p>
        </div>
      </button>

      <button
        type="button"
        onClick={() => onTogglePin(account.id)}
        aria-label={account.pinned ? `Unpin ${account.name}` : `Pin ${account.name}`}
        className={`shrink-0 rounded-md p-1 transition-colors cursor-pointer ${
          account.pinned ? 'text-[#D97757]' : 'text-[#8F8F98] opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-[#F5F5F5]'
        }`}
      >
        <Pin className="h-3 w-3" />
      </button>
    </div>
  );
});

export function AccountsLeftRail({
  accounts,
  nowMs,
  autoSwitchThresholdPct,
  serverGeminiConfigured,
  onOpenAdd,
  onConnectBuiltInGemini,
  onSelectGroup,
  onTogglePin,
}: AccountsLeftRailProps) {
  const [query, setQuery] = useState('');

  const { visible, readyCount } = useMemo(() => {
    const q = query.trim().toLowerCase();
    let ready = 0;
    const filtered: ConnectedAccount[] = [];
    for (let i = 0; i < accounts.length; i++) {
      const a = accounts[i];
      const st = computeAccountStats(a, nowMs, autoSwitchThresholdPct);
      if (st.effectiveStatus === 'ready' || st.effectiveStatus === 'switching-soon') ready += 1;
      if (!q || a.name.toLowerCase().includes(q) || a.groupLabel.toLowerCase().includes(q)) {
        filtered.push(a);
      }
    }
    filtered.sort((a, b) => Number(b.pinned) - Number(a.pinned));
    return { visible: filtered, readyCount: ready };
  }, [accounts, query, nowMs, autoSwitchThresholdPct]);

  const hasBuiltIn = accounts.some((a) => a.isBuiltInServer);

  return (
    <aside
      aria-label="Connected accounts"
      className="flex h-full w-full lg:w-[264px] flex-col border-r border-[#262626] bg-[#0A0A0A]"
    >
      <div className="px-4 py-4 border-b border-[#262626] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-[#F5F5F5]">Accounts</p>
            <p className="text-[11px] text-[#9A9AA3] tabular-nums" aria-live="polite">
              {accounts.length === 0 ? 'None connected' : `${readyCount} ready · ${accounts.length} saved`}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenAdd}
            aria-label="Connect account"
            className="rounded-lg border border-[#262626] bg-[#141414] p-1.5 text-[#F5F5F5] hover:border-[#D97757]/60 hover:text-[#D97757] transition-colors cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        {accounts.length > 0 && (
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#71717A]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find account…"
              aria-label="Filter accounts"
              className="w-full rounded-lg border border-[#262626] bg-[#141414] pl-8 pr-3 py-1.5 text-xs text-[#F5F5F5] placeholder:text-[#71717A] focus:border-[#D97757]/50 focus:outline-none"
            />
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-1">
        {accounts.length === 0 ? (
          <div className="px-3 py-6 text-center space-y-3">
            <p className="text-xs font-medium text-[#A1A1AA]">No accounts yet</p>
            <p className="text-[11px] leading-relaxed text-[#9A9AA3]">
              Connect your first provider account to track real usage and auto-switch on limits.
            </p>
            {serverGeminiConfigured && !hasBuiltIn && (
              <button
                type="button"
                onClick={onConnectBuiltInGemini}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#D97757] px-3 py-2 text-[11px] font-semibold text-[#0A0A0A] hover:bg-[#E28567] transition-colors cursor-pointer"
              >
                <Server className="h-3.5 w-3.5" />
                Use Built-in Gemini
              </button>
            )}
            <button
              type="button"
              onClick={onOpenAdd}
              className="w-full rounded-lg border border-[#262626] bg-[#141414] px-3 py-2 text-[11px] font-medium text-[#F5F5F5] hover:border-[#3A3A3A] transition-colors cursor-pointer"
            >
              Add Provider Account
            </button>
          </div>
        ) : visible.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-[#71717A]">No matching accounts.</p>
        ) : (
          visible.map((acc) => (
            <AccountRailRow
              key={acc.id}
              account={acc}
              nowMs={nowMs}
              autoSwitchThresholdPct={autoSwitchThresholdPct}
              onSelect={onSelectGroup}
              onTogglePin={onTogglePin}
            />
          ))
        )}
      </div>
    </aside>
  );
}
