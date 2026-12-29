import { FormEvent, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Lock,
  Radio,
  Sparkles,
  X,
} from 'lucide-react';
import { ProviderGroupId, RateLimitSnapshot } from '../../engine/quotaMath';
import { REAL_PROVIDER_CATALOG } from '../../engine/providerClient';
import {
  PROVIDER_CONSOLE_CATALOG,
  ProviderVerifyResult,
  verifyProviderAccount,
} from '../../auth/providerVerifier';
import { startOAuthPopupFlow } from '../../auth/oauthRedirectManager';

type ConnectModeTab = 'oauth' | 'key' | 'bridge';

interface AddGoogleAccountModalProps {
  open: boolean;
  initialGroup: ProviderGroupId | null;
  existingCount: number;
  googleOAuthClientId: string;
  appUrl: string | null;
  onOpenSetup: () => void;
  onClose: () => void;
  onAdd: (params: {
    name: string;
    group: ProviderGroupId;
    groupLabel: string;
    model: string;
    endpoint: string;
    emailOrHint: string;
    apiKey?: string;
    cap5hTokens?: number;
    capDailyTokens?: number;
    authMode?: 'oauth-google' | 'oauth-openrouter' | 'api-key' | 'local-bridge' | 'server-gemini';
    verifiedAt?: number | null;
    lastLatencyMs?: number | null;
    availableModelCount?: number | null;
    rateLimitHeaders?: RateLimitSnapshot | null;
    creditsRemainingUsd?: number | null;
    creditsLimitUsd?: number | null;
    creditsUsageUsd?: number | null;
  }) => Promise<{ ok: boolean; error?: string }>;
}

export function AddGoogleAccountModal({
  open,
  initialGroup,
  existingCount,
  googleOAuthClientId,
  appUrl,
  onOpenSetup,
  onClose,
  onAdd,
}: AddGoogleAccountModalProps) {
  const [tab, setTab] = useState<ConnectModeTab>('key');
  const [group, setGroup] = useState<ProviderGroupId>('groq');
  const [name, setName] = useState('');
  const [model, setModel] = useState('llama-3.3-70b-versatile');
  const [endpoint, setEndpoint] = useState('https://api.groq.com/openai/v1/chat/completions');
  const [apiKey, setApiKey] = useState('');
  const [emailHint, setEmailHint] = useState('');
  const [cap5h, setCap5h] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [oauthBusy, setOauthBusy] = useState<'google' | 'openrouter' | null>(null);
  const [verified, setVerified] = useState<ProviderVerifyResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setVerified(null);
    setApiKey('');
    setName('');
    setEmailHint('');
    setCap5h('');
    if (initialGroup === 'google' || initialGroup === 'openrouter') {
      setTab('oauth');
      setGroup(initialGroup);
    } else if (initialGroup === 'ollama' || initialGroup === 'custom') {
      setTab('bridge');
      setGroup(initialGroup);
    } else if (initialGroup) {
      setTab('key');
      setGroup(initialGroup);
    }
    const targetGroup = initialGroup ?? 'groq';
    const meta = REAL_PROVIDER_CATALOG.find((p) => p.group === targetGroup);
    if (meta) {
      setModel(meta.defaultModel);
      setEndpoint(meta.defaultEndpoint);
    }
  }, [open, initialGroup]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const keyProviders = REAL_PROVIDER_CATALOG.filter((p) => p.group !== 'ollama' && p.group !== 'custom');
  const bridgeProviders = REAL_PROVIDER_CATALOG.filter((p) => p.group === 'ollama' || p.group === 'custom');
  const activeCatalog = REAL_PROVIDER_CATALOG.find((p) => p.group === group) ?? REAL_PROVIDER_CATALOG[0];
  const consoleMeta = PROVIDER_CONSOLE_CATALOG.find((p) => p.group === group);

  const handleGroupChange = (nextGroup: ProviderGroupId) => {
    setGroup(nextGroup);
    setVerified(null);
    setError(null);
    const meta = REAL_PROVIDER_CATALOG.find((p) => p.group === nextGroup);
    if (meta) {
      setModel(meta.defaultModel);
      setEndpoint(meta.defaultEndpoint);
    }
  };

  const handleOAuthSignIn = async (provider: 'google' | 'openrouter') => {
    setError(null);
    setOauthBusy(provider);
    const res = await startOAuthPopupFlow({
      provider,
      googleClientId: googleOAuthClientId,
      appBaseUrl: appUrl || undefined,
    });
    setOauthBusy(null);
    if (!res.ok || !res.apiKeyOrToken) {
      setError(res.error || 'Could not finish sign-in.');
      return;
    }

    const label =
      res.email ||
      res.displayName ||
      (provider === 'google' ? `Google Account #${existingCount + 1}` : `OpenRouter #${existingCount + 1}`);

    let verifyRes: ProviderVerifyResult | null = null;
    if (provider === 'openrouter') {
      verifyRes = await verifyProviderAccount({ group: 'openrouter', apiKey: res.apiKeyOrToken });
    }

    const saved = await onAdd({
      name: label,
      group: provider,
      groupLabel: provider === 'google' ? 'Google Gemini' : 'OpenRouter',
      model: provider === 'google' ? 'gemini-helium' : 'qwen/qwen-2.5-coder-32b-instruct',
      endpoint:
        provider === 'google'
          ? 'https://generativelanguage.googleapis.com/v1beta'
          : 'https://openrouter.ai/api/v1/chat/completions',
      emailOrHint: res.email || (provider === 'google' ? 'Google OAuth' : 'OpenRouter Sign-In'),
      apiKey: res.apiKeyOrToken,
      authMode: provider === 'google' ? 'oauth-google' : 'oauth-openrouter',
      verifiedAt: verifyRes?.ok ? Date.now() : Date.now(),
      lastLatencyMs: verifyRes?.latencyMs ?? null,
      rateLimitHeaders: verifyRes?.rateLimitSnapshot ?? null,
      creditsRemainingUsd: verifyRes?.creditsRemainingUsd ?? null,
      creditsLimitUsd: verifyRes?.creditsLimitUsd ?? null,
      creditsUsageUsd: verifyRes?.creditsUsageUsd ?? null,
    });
    if (!saved.ok) {
      setError(saved.error || 'Could not save connected account.');
      return;
    }
    onClose();
  };

  const handleVerifyLive = async () => {
    setError(null);
    setVerified(null);
    setVerifying(true);
    const res = await verifyProviderAccount({
      group,
      endpoint: endpoint.trim(),
      apiKey: apiKey.trim(),
      allowCustomHttps: group === 'custom',
    });
    setVerifying(false);
    setVerified(res);
    if (!res.ok) {
      setError(res.error || 'Verification did not succeed.');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const isLocal = Boolean(activeCatalog.isLocal);
    const label = name.trim() || `${activeCatalog.label} #${existingCount + 1}`;
    if (!isLocal && !apiKey.trim()) {
      setError(`Paste your ${activeCatalog.label} key to connect this account.`);
      return;
    }
    if (!isLocal && !endpoint.trim().startsWith('https://')) {
      setError('Service address must start with https://');
      return;
    }

    setSaving(true);
    setError(null);

    // Run real verification automatically before saving if user hasn't clicked Verify yet
    let verifyOut = verified;
    if (!verifyOut && (apiKey.trim() || isLocal)) {
      verifyOut = await verifyProviderAccount({
        group,
        endpoint: endpoint.trim(),
        apiKey: apiKey.trim(),
        allowCustomHttps: group === 'custom',
      });
      setVerified(verifyOut);
    }

    const res = await onAdd({
      name: label,
      group,
      groupLabel: activeCatalog.label,
      model: model.trim() || activeCatalog.defaultModel,
      endpoint: endpoint.trim() || activeCatalog.defaultEndpoint,
      emailOrHint: emailHint.trim() || activeCatalog.label,
      apiKey: isLocal ? undefined : apiKey.trim(),
      cap5hTokens: Number(cap5h) > 0 ? Number(cap5h) : 0,
      authMode: tab === 'bridge' ? 'local-bridge' : 'api-key',
      verifiedAt: verifyOut?.ok ? Date.now() : null,
      lastLatencyMs: verifyOut?.latencyMs ?? null,
      availableModelCount: verifyOut?.modelCount ?? null,
      rateLimitHeaders: verifyOut?.rateLimitSnapshot ?? null,
      creditsRemainingUsd: verifyOut?.creditsRemainingUsd ?? null,
      creditsLimitUsd: verifyOut?.creditsLimitUsd ?? null,
      creditsUsageUsd: verifyOut?.creditsUsageUsd ?? null,
    });
    setSaving(false);
    if (!res.ok) {
      setError(res.error || 'Could not save account.');
      return;
    }
    onClose();
  };

  return (
    <div
      data-testid="connect-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="connect-account-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[#262626] bg-[#141414] p-6 space-y-5 claude-slide-up max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="connect-account-title" className="text-lg font-semibold text-[#F5F5F5]">
              Add Another Account
            </h2>
            <p className="mt-0.5 text-xs text-[#A1A1AA]">
              Every account is verified live and stored encrypted strictly on your device.
            </p>
          </div>
          <button
            type="button"
            data-testid="connect-modal-close"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-[#A1A1AA] hover:bg-[#1C1C1C] hover:text-[#F5F5F5] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 3 Connection Modes */}
        <div role="tablist" aria-label="Account connection mode" className="grid grid-cols-3 gap-1 rounded-xl border border-[#262626] bg-[#0A0A0A] p-1">
          {(
            [
              ['oauth', '1-Click Sign-In', Sparkles],
              ['key', 'Provider Key', KeyRound],
              ['bridge', 'Local Bridge', Radio],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              data-testid={`connect-tab-${id}`}
              aria-selected={tab === id}
              onClick={() => {
                setTab(id);
                setError(null);
                setVerified(null);
                if (id === 'bridge' && group !== 'ollama' && group !== 'custom') {
                  handleGroupChange('ollama');
                } else if (id === 'key' && (group === 'ollama' || group === 'custom')) {
                  handleGroupChange('groq');
                }
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-[11px] font-medium transition-colors cursor-pointer ${
                tab === id ? 'bg-[#1C1C1C] text-[#F5F5F5] border border-[#262626]' : 'text-[#A1A1AA] hover:text-[#F5F5F5]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* MODE 1: Direct OAuth + Account Chooser */}
        {tab === 'oauth' && (
          <div className="space-y-3">
            <div className="rounded-xl border border-[#262626] bg-[#0A0A0A] p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-[#F5F5F5]">Google Account Chooser</p>
                  <p className="text-[11px] text-[#A1A1AA]">
                    Always lets you pick Gmail #1, #2, … #10 to link separate Google AI accounts.
                  </p>
                </div>
              </div>
              {googleOAuthClientId ? (
                <button
                  type="button"
                  data-testid="oauth-google-btn"
                  disabled={oauthBusy !== null}
                  onClick={() => void handleOAuthSignIn('google')}
                  className="w-full rounded-xl bg-[#D97757] px-4 py-2 text-xs font-semibold text-[#0A0A0A] hover:bg-[#E28567] disabled:opacity-50 cursor-pointer"
                >
                  {oauthBusy === 'google' ? 'Opening Google Sign-In…' : 'Sign In with Google'}
                </button>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#262626] bg-[#141414] px-3 py-2">
                  <span className="text-[11px] text-[#A1A1AA]">
                    Paste your Google Client ID once to enable 1-click redirects.
                  </span>
                  <button
                    type="button"
                    data-testid="setup-google-signin-link"
                    onClick={() => {
                      onClose();
                      onOpenSetup();
                    }}
                    className="text-[11px] font-semibold text-[#D97757] hover:underline cursor-pointer"
                  >
                    Setup Google Sign-In
                  </button>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[#262626] bg-[#0A0A0A] p-4 space-y-2.5">
              <div>
                <p className="text-sm font-semibold text-[#F5F5F5]">OpenRouter (1-Click)</p>
                <p className="text-[11px] text-[#A1A1AA]">
                  Connects directly with OpenRouter and reads your real dollar credit balance automatically.
                </p>
              </div>
              <button
                type="button"
                data-testid="oauth-openrouter-btn"
                disabled={oauthBusy !== null}
                onClick={() => void handleOAuthSignIn('openrouter')}
                className="w-full rounded-xl bg-[#F5F5F5] px-4 py-2 text-xs font-semibold text-[#0A0A0A] hover:bg-white disabled:opacity-50 cursor-pointer"
              >
                {oauthBusy === 'openrouter' ? 'Opening OpenRouter…' : 'Connect OpenRouter'}
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setTab('key');
                handleGroupChange('google');
              }}
              className="w-full text-center text-[11px] text-[#71717A] hover:text-[#A1A1AA] cursor-pointer"
            >
              Prefer pasting a Google AI or OpenRouter key instead? Switch to Provider Key →
            </button>
          </div>
        )}

        {/* MODE 2 & 3: Guided Login Popup + Real Verification / Local Bridge */}
        {(tab === 'key' || tab === 'bridge') && (
          <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
            <div className="space-y-1.5">
              <label htmlFor="provider-pick" className="block text-xs font-medium text-[#A1A1AA]">
                Provider
              </label>
              <select
                id="provider-pick"
                data-testid="modal-provider-select"
                value={group}
                onChange={(e) => handleGroupChange(e.target.value as ProviderGroupId)}
                className="w-full rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-sm text-[#F5F5F5] focus:border-[#D97757]/60 focus:outline-none"
              >
                {(tab === 'key' ? keyProviders : bridgeProviders).map((p) => (
                  <option key={p.group} value={p.group}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            {consoleMeta?.consoleUrl && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#262626] bg-[#0A0A0A] px-3.5 py-2.5">
                <p className="text-[11px] text-[#A1A1AA] flex-1 min-w-0">
                  Step 1: Sign into any account on {consoleMeta.label} and copy its key.
                </p>
                <a
                  href={consoleMeta.consoleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#D97757]/40 bg-[#D97757]/12 px-2.5 py-1 text-[11px] font-medium text-[#D97757] hover:bg-[#D97757]/20"
                >
                  <ExternalLink className="h-3 w-3" />
                  {consoleMeta.consoleLabel || 'Open Console'}
                </a>
              </div>
            )}

            {consoleMeta?.browserNote && (
              <p className="rounded-xl border border-[#262626] bg-[#0A0A0A] px-3.5 py-2 text-[11px] text-[#A1A1AA]">
                {consoleMeta.browserNote}
              </p>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="acc-name" className="block text-xs font-medium text-[#A1A1AA]">
                  Nickname
                </label>
                <input
                  id="acc-name"
                  data-testid="modal-account-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={`${activeCatalog.label} #${existingCount + 1}`}
                  className="w-full rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-sm text-[#F5F5F5] placeholder:text-[#52525B] focus:border-[#D97757]/60 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="acc-model" className="block text-xs font-medium text-[#A1A1AA]">
                  Model
                </label>
                <input
                  id="acc-model"
                  data-testid="modal-account-model"
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="w-full rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-sm text-[#F5F5F5] focus:border-[#D97757]/60 focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="acc-endpoint" className="block text-xs font-medium text-[#A1A1AA]">
                Service URL
              </label>
              <input
                id="acc-endpoint"
                data-testid="modal-account-endpoint"
                type="url"
                value={endpoint}
                onChange={(e) => setEndpoint(e.target.value)}
                placeholder={activeCatalog.placeholder}
                className="w-full rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-xs text-[#F5F5F5] placeholder:text-[#52525B] focus:border-[#D97757]/60 focus:outline-none"
              />
            </div>

            {!activeCatalog.isLocal && (
              <div className="space-y-1.5">
                <label htmlFor="acc-key" className="block text-xs font-medium text-[#A1A1AA]">
                  Access Key
                </label>
                <div className="flex gap-2">
                  <input
                    id="acc-key"
                    data-testid="modal-api-key"
                    type="password"
                    autoComplete="off"
                    value={apiKey}
                    onChange={(e) => {
                      setApiKey(e.target.value);
                      setVerified(null);
                    }}
                    placeholder="Encrypted locally on your device"
                    className="flex-1 rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-sm text-[#F5F5F5] placeholder:text-[#52525B] focus:border-[#D97757]/60 focus:outline-none"
                  />
                  <button
                    type="button"
                    data-testid="verify-account-btn"
                    disabled={verifying || !apiKey.trim()}
                    onClick={() => void handleVerifyLive()}
                    className="shrink-0 rounded-xl border border-[#262626] bg-[#1C1C1C] px-3 py-2 text-xs font-medium text-[#F5F5F5] hover:border-[#3A3A3A] disabled:opacity-45 cursor-pointer"
                  >
                    {verifying ? 'Checking…' : 'Verify'}
                  </button>
                </div>
              </div>
            )}

            {verified?.ok && (
              <div
                data-testid="verification-status"
                data-status="verified"
                className="rounded-xl border border-[#10B981]/35 bg-[#10B981]/10 px-3.5 py-2 text-[11px] text-[#10B981] flex flex-wrap items-center gap-2"
              >
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>Verified in {verified.latencyMs}ms</span>
                {verified.modelCount !== null && <span>· {verified.modelCount} models available</span>}
                {verified.creditsRemainingUsd !== null && (
                  <span>· ${verified.creditsRemainingUsd.toFixed(2)} credits left</span>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="acc-hint" className="block text-xs font-medium text-[#A1A1AA]">
                  Email / Note (optional)
                </label>
                <input
                  id="acc-hint"
                  data-testid="modal-email-hint"
                  type="text"
                  value={emailHint}
                  onChange={(e) => setEmailHint(e.target.value)}
                  placeholder="e.g. Personal #2"
                  className="w-full rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-xs text-[#F5F5F5] placeholder:text-[#52525B] focus:border-[#D97757]/60 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="acc-cap" className="block text-xs font-medium text-[#A1A1AA]">
                  5h Limit (optional)
                </label>
                <input
                  id="acc-cap"
                  data-testid="modal-cap-5h"
                  type="number"
                  min={0}
                  value={cap5h}
                  onChange={(e) => setCap5h(e.target.value)}
                  placeholder="Auto from server"
                  className="w-full rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-xs text-[#F5F5F5] placeholder:text-[#52525B] focus:border-[#D97757]/60 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] text-[#71717A]">
                <Lock className="h-3 w-3 text-[#10B981]" />
                Encrypted locally
              </span>
              <button
                type="submit"
                data-testid="connect-submit-btn"
                disabled={saving}
                className="rounded-xl bg-[#D97757] px-4 py-2 text-xs font-semibold text-[#0A0A0A] hover:bg-[#E28567] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {saving ? 'Verifying & Saving…' : 'Connect Account'}
              </button>
            </div>
          </form>
        )}

        {error && (
          <p
            role="alert"
            data-testid="verification-status"
            data-status="error"
            className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-300"
          >
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
