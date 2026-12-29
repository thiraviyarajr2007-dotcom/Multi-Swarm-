import { FormEvent, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { ConnectedAccount } from '../../engine/quotaMath';
import {
  CreateGatewayKeyInput,
  CreatedGatewayKeyResult,
  GatewayKeyRecord,
  GatewayKeyScope,
} from '../../../gateway/keyManager';
import { VIRTUAL_MODEL_ALIASES, resolveGatewayModelRoute } from '../../../gateway/modelRouter';
import { GatewayHealthStatus } from '../../store/superAgentStore';

interface ApiKeyGatewaySectionProps {
  accounts: ConnectedAccount[];
  autoSwitchThresholdPct: number;
  gatewayKeys: GatewayKeyRecord[];
  gatewayEndpoint: string;
  gatewayStatus: GatewayHealthStatus;
  onCreateKey: (input: CreateGatewayKeyInput) => Promise<CreatedGatewayKeyResult>;
  onTogglePause: (id: string) => void;
  onRotateKey: (id: string) => Promise<{ newRecord: GatewayKeyRecord; plaintextKey: string } | null>;
  onRevokeKey: (id: string) => void;
  onDeleteKey: (id: string) => void;
  onSetEndpoint: (url: string) => void;
  onCheckHealth: () => Promise<void>;
}

type SnippetTab = 'curl' | 'python' | 'node' | 'ide';

export function ApiKeyGatewaySection({
  accounts,
  autoSwitchThresholdPct,
  gatewayKeys,
  gatewayEndpoint,
  gatewayStatus,
  onCreateKey,
  onTogglePause,
  onRotateKey,
  onRevokeKey,
  onDeleteKey,
  onSetEndpoint,
  onCheckHealth,
}: ApiKeyGatewaySectionProps) {
  const [label, setLabel] = useState('');
  const [scope, setScope] = useState<GatewayKeyScope>('swarm-execute');
  const [selectedModels, setSelectedModels] = useState<string[]>(['swarm/*']);
  const [expiryDays, setExpiryDays] = useState<string>('');
  const [dailyReqCap, setDailyReqCap] = useState<string>('');
  const [dailyTokCap, setDailyTokCap] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Strictly ephemeral show-once secret state — cleared as soon as user dismisses it.
  const [revealedKey, setRevealedKey] = useState<{
    label: string;
    plaintext: string;
    keyHash: string;
  } | null>(null);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [snippetTab, setSnippetTab] = useState<SnippetTab>('curl');
  const [routeModel, setRouteModel] = useState<string>('swarm/auto');

  const connectedGroups = useMemo(
    () => Array.from(new Set(accounts.filter((a) => a.enabled).map((a) => a.group))),
    [accounts]
  );

  const modelChoices = useMemo(() => {
    const base = [
      { id: '*', label: 'All Models & Aliases' },
      { id: 'swarm/*', label: 'All Swarm Modes' },
      ...VIRTUAL_MODEL_ALIASES.map((a) => ({ id: a.id, label: a.label })),
    ];
    for (const grp of connectedGroups) {
      base.push({ id: `${grp}/*`, label: `${grp}/*` });
    }
    return base;
  }, [connectedGroups]);

  const routePreview = useMemo(
    () =>
      resolveGatewayModelRoute({
        model: routeModel,
        prompt: 'Build a clean API endpoint with tests and review',
        accounts,
        preSwitchPct: autoSwitchThresholdPct,
      }),
    [routeModel, accounts, autoSwitchThresholdPct]
  );

  const cleanEndpoint = gatewayEndpoint.trim().replace(/\/+$/, '') || 'http://127.0.0.1:8787/v1';

  const snippets: Record<SnippetTab, string> = useMemo(
    () => ({
      curl: `curl ${cleanEndpoint}/chat/completions \\
  -H "Authorization: Bearer <YOUR_SWARM_KEY>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "swarm/auto",
    "stream": true,
    "messages": [{"role": "user", "content": "Review this function for edge cases"}]
  }'`,
      python: `from openai import OpenAI

client = OpenAI(
    base_url="${cleanEndpoint}",
    api_key="<YOUR_SWARM_KEY>",
)

reply = client.chat.completions.create(
    model="swarm/auto",
    messages=[{"role": "user", "content": "Write unit tests for auth.py"}],
)
print(reply.choices[0].message.content)`,
      node: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${cleanEndpoint}",
  apiKey: "<YOUR_SWARM_KEY>",
});

const reply = await client.chat.completions.create({
  model: "swarm/auto",
  messages: [{ role: "user", content: "Summarize this TypeScript file" }],
});
console.log(reply.choices[0].message.content);`,
      ide: `Base URL: ${cleanEndpoint}
API Key:  <YOUR_SWARM_KEY>
Model:    swarm/auto   (or swarm/hyper, swarm/max-free, swarm/best-of-n, swarm/fast)`,
    }),
    [cleanEndpoint]
  );

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard may be blocked in restricted contexts
    }
  };

  const toggleModelChoice = (id: string) => {
    setSelectedModels((prev) => {
      if (id === '*') return ['*'];
      const withoutStar = prev.filter((m) => m !== '*');
      if (withoutStar.includes(id)) {
        const next = withoutStar.filter((m) => m !== id);
        return next.length > 0 ? next : ['swarm/*'];
      }
      return [...withoutStar, id];
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!label.trim()) {
      setFormError('Give this key a short label (for example, "Cursor Laptop").');
      return;
    }

    const parsedExpiryDays = expiryDays.trim() ? Number(expiryDays) : NaN;
    const expiresAt =
      Number.isFinite(parsedExpiryDays) && parsedExpiryDays > 0
        ? Date.now() + parsedExpiryDays * 86_400_000
        : null;

    const parsedReqCap = dailyReqCap.trim() ? Number(dailyReqCap) : NaN;
    const parsedTokCap = dailyTokCap.trim() ? Number(dailyTokCap) : NaN;

    setCreating(true);
    try {
      const created = await onCreateKey({
        label: label.trim(),
        scope,
        allowedModels: selectedModels,
        expiresAt,
        dailyRequestBudget: Number.isFinite(parsedReqCap) && parsedReqCap > 0 ? parsedReqCap : null,
        dailyTokenBudget: Number.isFinite(parsedTokCap) && parsedTokCap > 0 ? parsedTokCap : null,
      });
      setRevealedKey({
        label: created.record.label,
        plaintext: created.plaintextKey,
        keyHash: created.record.keyHash,
      });
      setLabel('');
      setExpiryDays('');
      setDailyReqCap('');
      setDailyTokCap('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to create key right now.');
    } finally {
      setCreating(false);
    }
  };

  const handleRotate = async (id: string) => {
    const rotated = await onRotateKey(id);
    if (rotated) {
      setRevealedKey({
        label: rotated.newRecord.label,
        plaintext: rotated.plaintextKey,
        keyHash: rotated.newRecord.keyHash,
      });
    }
  };

  return (
    <section
      data-testid="api-key-gateway-section"
      className="rounded-2xl border border-[#262626] bg-[#141414] p-5 space-y-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#D97757]" aria-hidden="true" />
            <h2 className="text-base font-semibold text-[#F5F5F5]">API Key / Use Anywhere</h2>
          </div>
          <p className="text-xs text-[#A1A1AA] max-w-2xl leading-relaxed">
            Create one single key to connect Cursor, Cline, VS Code extensions, Python, Node, n8n, or curl to all your linked accounts with automatic rate-limit switching and Privacy Shield.
          </p>
        </div>

        <button
          type="button"
          data-testid="check-local-gateway-btn"
          onClick={() => void onCheckHealth()}
          disabled={gatewayStatus.checking}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#262626] bg-[#1C1C1C] px-3 py-2 text-xs font-medium text-[#F5F5F5] hover:border-[#D97757]/50 disabled:opacity-50 cursor-pointer shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${gatewayStatus.checking ? 'animate-spin' : ''}`} />
          Check Local Gateway
        </button>
      </div>

      {/* Honest Web Preview Notice & Endpoint Bar */}
      <div className="rounded-xl border border-[#262626] bg-[#0A0A0A] p-3.5 space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-xs">
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${
                gatewayStatus.reachable ? 'bg-[#10B981]' : 'bg-[#71717A]'
              }`}
              aria-hidden="true"
            />
            <span
              data-testid="gateway-status-text"
              className={gatewayStatus.reachable ? 'text-[#10B981]' : 'text-[#A1A1AA]'}
            >
              {gatewayStatus.message}
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <label htmlFor="gateway-endpoint-input" className="text-[11px] text-[#71717A] shrink-0">
            Gateway Base URL
          </label>
          <input
            id="gateway-endpoint-input"
            type="url"
            value={gatewayEndpoint}
            onChange={(e) => onSetEndpoint(e.target.value)}
            placeholder="http://127.0.0.1:8787/v1"
            className="flex-1 min-w-0 rounded-lg border border-[#262626] bg-[#141414] px-3 py-1.5 text-xs text-[#F5F5F5] focus:border-[#D97757] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void copyText('npm run gateway', 'gw-cmd')}
            className="inline-flex items-center gap-1 rounded-lg border border-[#262626] bg-[#1C1C1C] px-2.5 py-1.5 text-[11px] text-[#F5F5F5] cursor-pointer shrink-0"
          >
            {copiedId === 'gw-cmd' ? <Check className="h-3 w-3 text-[#10B981]" /> : <Copy className="h-3 w-3" />}
            Copy start command
          </button>
        </div>

        <p className="text-[11px] text-[#71717A] leading-relaxed">
          Web Preview mode never pretends a server is running inside your browser tab. To serve requests externally, run <code className="text-[#A1A1AA]">npm run gateway</code> on your laptop, start the gateway inside the Antigravity extension, or deploy the included <code className="text-[#A1A1AA]">gateway/deploy/</code> template.
        </p>
      </div>

      {/* Show-Once Secret Banner */}
      {revealedKey && (
        <div
          data-testid="revealed-gateway-key-banner"
          className="rounded-xl border border-[#D97757]/50 bg-[#D97757]/10 p-4 space-y-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#F5F5F5]">
              <ShieldAlert className="h-4 w-4 text-[#D97757]" aria-hidden="true" />
              Save your new key for &ldquo;{revealedKey.label}&rdquo; — shown only once
            </div>
            <button
              type="button"
              data-testid="dismiss-revealed-key-btn"
              onClick={() => setRevealedKey(null)}
              aria-label="Dismiss key preview"
              className="rounded-lg p-1 text-[#A1A1AA] hover:text-[#F5F5F5] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <code
              data-testid="revealed-gateway-key-value"
              className="flex-1 min-w-0 break-all rounded-lg border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-xs font-mono text-[#F5F5F5]"
            >
              {revealedKey.plaintext}
            </code>
            <button
              type="button"
              data-testid="copy-revealed-key-btn"
              onClick={() => void copyText(revealedKey.plaintext, 'revealed-key')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#F5F5F5] px-3 py-2 text-xs font-semibold text-[#0A0A0A] hover:bg-white cursor-pointer shrink-0"
            >
              {copiedId === 'revealed-key' ? <Check className="h-3.5 w-3.5 text-[#10B981]" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedId === 'revealed-key' ? 'Copied' : 'Copy Key'}
            </button>
          </div>

          <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between text-[11px] text-[#A1A1AA]">
            <span className="truncate">
              Only the SHA-256 hash is stored locally ({revealedKey.keyHash.slice(0, 12)}…).
            </span>
            <button
              type="button"
              onClick={() => void copyText(revealedKey.keyHash, 'revealed-hash')}
              className="inline-flex items-center gap-1 text-[#D97757] hover:underline cursor-pointer shrink-0"
            >
              {copiedId === 'revealed-hash' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              Copy SHA-256 hash for gateway server
            </button>
          </div>
        </div>
      )}

      {/* Create Key Form */}
      <form onSubmit={handleSubmit} className="rounded-xl border border-[#262626] bg-[#0F0F0F] p-4 space-y-3.5">
        <h3 className="text-xs font-semibold text-[#F5F5F5]">Create Unified API Key</h3>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <label htmlFor="gw-key-label" className="text-[11px] text-[#A1A1AA]">
              Key Label
            </label>
            <input
              id="gw-key-label"
              data-testid="gateway-key-label-input"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Cursor Laptop"
              className="w-full rounded-lg border border-[#262626] bg-[#141414] px-3 py-1.5 text-xs text-[#F5F5F5] focus:border-[#D97757] focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="gw-key-scope" className="text-[11px] text-[#A1A1AA]">
              Permission
            </label>
            <select
              id="gw-key-scope"
              data-testid="gateway-key-scope-select"
              value={scope}
              onChange={(e) => setScope(e.target.value as GatewayKeyScope)}
              className="w-full rounded-lg border border-[#262626] bg-[#141414] px-3 py-1.5 text-xs text-[#F5F5F5] focus:border-[#D97757] focus:outline-none"
            >
              <option value="swarm-execute">Use Swarm (full access)</option>
              <option value="read-only">View Only (models &amp; usage)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="gw-key-expiry" className="text-[11px] text-[#A1A1AA]">
              Expire After (days, optional)
            </label>
            <input
              id="gw-key-expiry"
              type="number"
              min={1}
              value={expiryDays}
              onChange={(e) => setExpiryDays(e.target.value)}
              placeholder="Never"
              className="w-full rounded-lg border border-[#262626] bg-[#141414] px-3 py-1.5 text-xs text-[#F5F5F5] focus:border-[#D97757] focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="gw-key-req-cap" className="text-[11px] text-[#A1A1AA]">
              Daily Limits (calls / tokens)
            </label>
            <div className="flex gap-1.5">
              <input
                id="gw-key-req-cap"
                type="number"
                min={1}
                value={dailyReqCap}
                onChange={(e) => setDailyReqCap(e.target.value)}
                placeholder="Calls"
                className="w-1/2 rounded-lg border border-[#262626] bg-[#141414] px-2.5 py-1.5 text-xs text-[#F5F5F5] focus:border-[#D97757] focus:outline-none"
              />
              <input
                type="number"
                min={1}
                aria-label="Daily token limit"
                value={dailyTokCap}
                onChange={(e) => setDailyTokCap(e.target.value)}
                placeholder="Tokens"
                className="w-1/2 rounded-lg border border-[#262626] bg-[#141414] px-2.5 py-1.5 text-xs text-[#F5F5F5] focus:border-[#D97757] focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="text-[11px] text-[#A1A1AA]">Allowed Models</p>
          <div className="flex flex-wrap gap-1.5">
            {modelChoices.map((choice) => {
              const active = selectedModels.includes(choice.id);
              return (
                <button
                  key={choice.id}
                  type="button"
                  onClick={() => toggleModelChoice(choice.id)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] transition-colors cursor-pointer ${
                    active
                      ? 'border-[#D97757] bg-[#D97757]/15 text-[#F5F5F5]'
                      : 'border-[#262626] bg-[#141414] text-[#A1A1AA] hover:text-[#F5F5F5]'
                  }`}
                >
                  {choice.label}
                </button>
              );
            })}
          </div>
        </div>

        {formError && <p className="text-xs text-amber-400">{formError}</p>}

        <button
          type="submit"
          data-testid="create-gateway-key-btn"
          disabled={creating}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#F5F5F5] px-4 py-2 text-xs font-semibold text-[#0A0A0A] hover:bg-white disabled:opacity-50 cursor-pointer"
        >
          <KeyRound className="h-3.5 w-3.5" />
          {creating ? 'Generating…' : 'Generate Key'}
        </button>
      </form>

      {/* Active & Past Keys List */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-[#F5F5F5]">
            Your Keys ({gatewayKeys.length})
          </h3>
          <span className="text-[11px] text-[#71717A]">Plain keys are never stored</span>
        </div>

        {gatewayKeys.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[#262626] bg-[#0A0A0A] px-4 py-4 text-xs text-[#71717A]">
            No unified API keys created yet. Generate one above to plug your connected accounts into Cursor, Cline, Python, or curl.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {gatewayKeys.map((k) => {
              const statusColor =
                k.status === 'active'
                  ? 'text-[#10B981]'
                  : k.status === 'paused'
                    ? 'text-[#F59E0B]'
                    : 'text-[#71717A]';
              return (
                <article
                  key={k.id}
                  data-testid={`gateway-key-card-${k.id}`}
                  className="rounded-xl border border-[#262626] bg-[#0F0F0F] p-3.5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#F5F5F5]">{k.label}</p>
                      <p className="text-[11px] font-mono text-[#A1A1AA]">{k.prefix}</p>
                    </div>
                    <span className={`text-[11px] font-medium capitalize shrink-0 ${statusColor}`}>
                      {k.status}
                    </span>
                  </div>

                  <p className="text-[11px] text-[#71717A] leading-relaxed">
                    {k.scope === 'swarm-execute' ? 'Use Swarm' : 'View Only'} · Models:{' '}
                    {k.allowedModels.join(', ')}
                    {k.expiresAt ? ` · Expires ${new Date(k.expiresAt).toLocaleDateString()}` : ''}
                  </p>

                  <p className="text-[11px] text-[#A1A1AA] tabular-nums">
                    Today: {k.requestsToday} calls / {k.tokensToday} tok · Total: {k.totalRequests} calls · Switches: {k.accountSwitches}
                  </p>

                  <div className="flex flex-wrap items-center gap-1.5 border-t border-[#262626] pt-2">
                    {k.status !== 'revoked' && (
                      <>
                        <button
                          type="button"
                          onClick={() => onTogglePause(k.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#262626] bg-[#1C1C1C] px-2 py-1 text-[10px] text-[#F5F5F5] cursor-pointer"
                        >
                          {k.status === 'active' ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                          {k.status === 'active' ? 'Pause' : 'Resume'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRotate(k.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#262626] bg-[#1C1C1C] px-2 py-1 text-[10px] text-[#F5F5F5] cursor-pointer"
                        >
                          <RotateCw className="h-3 w-3" />
                          Rotate
                        </button>
                        <button
                          type="button"
                          onClick={() => onRevokeKey(k.id)}
                          className="rounded-lg border border-[#262626] bg-[#1C1C1C] px-2 py-1 text-[10px] text-amber-400 cursor-pointer"
                        >
                          Revoke
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteKey(k.id)}
                      aria-label={`Delete ${k.label}`}
                      className="ml-auto rounded-lg border border-[#262626] bg-[#1C1C1C] p-1 text-[#71717A] hover:text-amber-400 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Model Route Preview (Uses real connected accounts, zero fake responses) */}
      <div className="rounded-xl border border-[#262626] bg-[#0F0F0F] p-4 space-y-2.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="text-xs font-semibold text-[#F5F5F5]">Live Route Preview</h3>
          <select
            aria-label="Select model alias to preview"
            value={routeModel}
            onChange={(e) => setRouteModel(e.target.value)}
            className="rounded-lg border border-[#262626] bg-[#141414] px-2.5 py-1 text-xs text-[#F5F5F5] focus:border-[#D97757] focus:outline-none"
          >
            {VIRTUAL_MODEL_ALIASES.map((a) => (
              <option key={a.id} value={a.id}>
                {a.id} — {a.label}
              </option>
            ))}
          </select>
        </div>
        <p className="text-xs text-[#A1A1AA]">{routePreview.routeReason}</p>
        <p className="text-[11px] text-[#71717A]">
          Active layers: {routePreview.layerPlan.activeLayers.map((l) => `L${l}`).join(' → ')} · Parallel lanes:{' '}
          {routePreview.layerPlan.desiredBuilderLanes}
        </p>
      </div>

      {/* Plug-and-Play Snippets */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {(
              [
                ['curl', 'cURL'],
                ['python', 'Python'],
                ['node', 'Node'],
                ['ide', 'Cursor / Cline'],
              ] as const
            ).map(([id, text]) => (
              <button
                key={id}
                type="button"
                data-testid={`snippet-tab-${id}`}
                onClick={() => setSnippetTab(id)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                  snippetTab === id
                    ? 'border-[#F5F5F5] bg-[#F5F5F5] text-[#0A0A0A]'
                    : 'border-[#262626] bg-[#0F0F0F] text-[#A1A1AA] hover:text-[#F5F5F5]'
                }`}
              >
                {text}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void copyText(snippets[snippetTab], `snippet-${snippetTab}`)}
            className="inline-flex items-center gap-1 rounded-lg border border-[#262626] bg-[#1C1C1C] px-2.5 py-1 text-[11px] text-[#F5F5F5] cursor-pointer"
          >
            {copiedId === `snippet-${snippetTab}` ? (
              <Check className="h-3 w-3 text-[#10B981]" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            Copy snippet
          </button>
        </div>

        <pre
          data-testid="gateway-snippet-code"
          className="overflow-x-auto rounded-xl border border-[#262626] bg-[#0A0A0A] p-3.5 text-[11px] leading-relaxed font-mono text-[#E4E4E7]"
        >
          <code>{snippets[snippetTab]}</code>
        </pre>
      </div>
    </section>
  );
}
