import { useMemo } from 'react';
import { Lock, ShieldCheck, Sparkles, Wand2 } from 'lucide-react';
import {
  LayerId,
  LayerOverrides,
  SWARM_LAYERS,
} from '../../config/swarmLayers';
import { computeLayerAssignments } from '../../engine/layerDirector';
import { ConnectedAccount } from '../../engine/quotaMath';
import { SwarmExecutionPreset } from '../../engine/roleDispatcher';

interface SevenLayerTeamMapProps {
  accounts: ConnectedAccount[];
  preset: SwarmExecutionPreset;
  layerOverrides: LayerOverrides;
  autoSwitchThresholdPct: number;
  onSetLayerOverride: (layerId: LayerId, accountId: string | null) => void;
  onAutoAssignLayers: () => void;
}

export function SevenLayerTeamMap({
  accounts,
  preset,
  layerOverrides,
  autoSwitchThresholdPct,
  onSetLayerOverride,
  onAutoAssignLayers,
}: SevenLayerTeamMapProps) {
  const assignments = useMemo(
    () =>
      computeLayerAssignments({
        accounts,
        preset,
        layerOverrides,
        preSwitchPct: autoSwitchThresholdPct,
      }),
    [accounts, preset, layerOverrides, autoSwitchThresholdPct]
  );

  const directorLayer = SWARM_LAYERS[1];
  const directorSlot = assignments.slots[1];
  const otherLayers = SWARM_LAYERS.filter((l) => l.id !== 1);
  const overrideCount = Object.keys(layerOverrides).length;

  return (
    <section
      data-testid="seven-layer-team-map"
      aria-label="7-Layer Team Map"
      className="space-y-4"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold text-[#F5F5F5]">7-Layer Team Map</h2>
          <p className="text-xs text-[#A1A1AA]">
            Every request flows cleanly from privacy protection through planning, parallel building, and 2nd-AI checking.
          </p>
        </div>

        <button
          type="button"
          data-testid="auto-assign-layers-btn"
          onClick={onAutoAssignLayers}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[#D97757]/45 bg-[#D97757]/12 px-3.5 py-2 text-xs font-semibold text-[#D97757] hover:bg-[#D97757]/20 transition-colors cursor-pointer self-start sm:self-auto"
        >
          <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
          Auto-Assign Best Accounts
          {overrideCount > 0 ? ` (${overrideCount} custom)` : ''}
        </button>
      </div>

      {/* Pinned Layer 1: Team Director (Always Active) */}
      <div
        data-testid="layer-card-1"
        className="rounded-2xl border border-[#D97757]/55 bg-[#D97757]/8 p-5 space-y-3"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#F5F5F5]">
                <Sparkles className="h-4 w-4 text-[#D97757]" aria-hidden="true" />
                Layer 1: {directorLayer.friendlyTitle} (Always Active)
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#10B981]">
                <Lock className="h-3 w-3" aria-hidden="true" />
                {directorSlot.reservedPct}% reserved
              </span>
            </div>
            <p className="text-xs text-[#D4D4D8] leading-relaxed">{directorLayer.subtitle}</p>
          </div>

          <div className="shrink-0 space-y-1 text-left sm:text-right">
            <p className="text-[11px] text-[#A1A1AA]">Assigned Lead</p>
            <p
              data-testid="layer-1-assigned-badge"
              className="text-xs font-semibold text-[#F5F5F5] whitespace-nowrap"
            >
              {directorSlot.primaryAccount
                ? `${directorSlot.primaryAccount.name} · ${directorSlot.primaryAccount.model}`
                : 'No account connected yet'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 border-t border-[#D97757]/25 pt-3 sm:grid-cols-2 sm:items-end">
          <div className="space-y-1">
            <label htmlFor="layer-select-1" className="block text-[11px] font-medium text-[#D4D4D8]">
              Team Director Account
            </label>
            <select
              id="layer-select-1"
              data-testid="layer-select-1"
              value={layerOverrides[1] ?? ''}
              onChange={(e) => onSetLayerOverride(1, e.target.value || null)}
              className="w-full rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-xs text-[#F5F5F5] focus:border-[#D97757]/60 focus:outline-none"
            >
              <option value="">Automatic (Strongest Connected)</option>
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({acc.groupLabel} · {acc.model})
                </option>
              ))}
            </select>
          </div>

          <div className="text-[11px] text-[#A1A1AA] space-y-0.5">
            <p className="font-medium text-[#D4D4D8]">Backup Order</p>
            <p className="truncate">
              {directorSlot.backupAccounts.length > 0
                ? directorSlot.backupAccounts.slice(0, 3).map((b) => b.name).join(' → ')
                : accounts.length === 0
                  ? 'Connect more accounts to add automatic backups'
                  : 'Single account connected'}
            </p>
          </div>
        </div>
      </div>

      {/* Remaining Layers (0, 2, 3, 4, 5, 6) */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {otherLayers.map((layer) => {
          const slot = assignments.slots[layer.id];
          const primaryLabel = layer.isLocalOnly
            ? 'Runs on this device'
            : slot.assignedAccounts.length > 1
              ? `${slot.assignedAccounts.length} lanes (${Array.from(
                  new Set(slot.assignedAccounts.map((a) => a.name))
                )
                  .slice(0, 2)
                  .join(', ')})`
              : slot.primaryAccount
                ? `${slot.primaryAccount.name} · ${slot.primaryAccount.model}`
                : 'Waiting for account';

          return (
            <article
              key={layer.id}
              data-testid={`layer-card-${layer.id}`}
              className="rounded-2xl border border-[#262626] bg-[#141414] p-4 space-y-3 flex flex-col"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-[11px] font-semibold text-[#D97757]">
                    Layer {layer.id}
                    {layer.alwaysActive ? ' · Always On' : ''}
                  </p>
                  <h3 className="text-sm font-semibold text-[#F5F5F5]">{layer.friendlyTitle}</h3>
                </div>
                {layer.id === 5 && slot.distinctFromLayer4 ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-medium text-[#10B981]">
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                    2nd Provider
                  </span>
                ) : slot.reservedPoolLocked ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-medium text-[#10B981]">
                    <Lock className="h-3 w-3" aria-hidden="true" />
                    {slot.reservedPct}% reserve
                  </span>
                ) : (
                  <span className="shrink-0 text-[10px] text-[#9A9AA3]">
                    {layer.isLocalOnly ? 'Local' : layer.isParallel ? 'Parallel' : 'Auto'}
                  </span>
                )}
              </div>

              <p className="text-xs text-[#A1A1AA] leading-relaxed flex-1">{layer.subtitle}</p>

              <div className="space-y-1 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#9A9AA3]">Assigned</span>
                  <span className="truncate font-medium text-[#F5F5F5]">{primaryLabel}</span>
                </div>
                {!layer.isLocalOnly && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#9A9AA3]">Backups</span>
                    <span className="truncate text-[#A1A1AA]">
                      {slot.backupAccounts.length > 0
                        ? slot.backupAccounts.slice(0, 2).map((b) => b.name).join(' → ')
                        : 'None yet'}
                    </span>
                  </div>
                )}
                <p className="text-[11px] text-[#9A9AA3] pt-0.5">{slot.statusNote}</p>
              </div>

              {layer.allowsAccountOverride && (
                <div className="pt-2 border-t border-[#262626]">
                  <label htmlFor={`layer-select-${layer.id}`} className="sr-only">
                    Override account for Layer {layer.id} {layer.friendlyTitle}
                  </label>
                  <select
                    id={`layer-select-${layer.id}`}
                    data-testid={`layer-select-${layer.id}`}
                    value={layerOverrides[layer.id] ?? ''}
                    onChange={(e) => onSetLayerOverride(layer.id, e.target.value || null)}
                    className="w-full rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-1.5 text-xs text-[#F5F5F5] focus:border-[#D97757]/60 focus:outline-none"
                  >
                    <option value="">Automatic (Best Fit)</option>
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name} ({acc.groupLabel})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
