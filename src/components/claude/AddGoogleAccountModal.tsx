import { FormEvent, useState } from 'react';
import { Lock, X } from 'lucide-react';
import { ProviderGroupId } from '../../engine/quotaMath';
import { REAL_PROVIDER_CATALOG } from '../../engine/providerClient';

interface AddGoogleAccountModalProps {
  open: boolean;
  existingCount: number;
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
  }) => Promise<{ ok: boolean; error?: string }>;
}

export function AddGoogleAccountModal({ open, existingCount, onClose, onAdd }: AddGoogleAccountModalProps) {
  const [group, setGroup] = useState<ProviderGroupId>('groq');
  const [name, setName] = useState('');
  const [model, setModel] = useState('llama-3.3-70b-versatile');
  const [endpoint, setEndpoint] = useState('https://api.groq.com/openai/v1/chat/completions');
  const [apiKey, setApiKey] = useState('');
  const [emailHint, setEmailHint] = useState('');
  const [cap5h, setCap5h] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  // Exclude built-in server Gemini from manual key form
  const selectable = REAL_PROVIDER_CATALOG.filter((p) => p.group !== 'google');
  const activeMeta = selectable.find((p) => p.group === group) ?? selectable[0];

  const handleGroupChange = (nextGroup: ProviderGroupId) => {
    setGroup(nextGroup);
    const meta = selectable.find((p) => p.group === nextGroup);
    if (meta) {
      setModel(meta.defaultModel);
      setEndpoint(meta.defaultEndpoint);
    }
    setError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const label = name.trim() || `${activeMeta.label} #${existingCount + 1}`;
    if (!activeMeta.isLocal && !apiKey.trim()) {
      setError(`Paste your ${activeMeta.label} key to connect this account.`);
      return;
    }
    if (!endpoint.trim().startsWith('https://') && !activeMeta.isLocal) {
      setError('Endpoint must start with https://');
      return;
    }
    setSaving(true);
    setError(null);
    const res = await onAdd({
      name: label,
      group,
      groupLabel: activeMeta.label,
      model: model.trim() || activeMeta.defaultModel,
      endpoint: endpoint.trim() || activeMeta.defaultEndpoint,
      emailOrHint: emailHint.trim() || activeMeta.label,
      apiKey: activeMeta.isLocal ? undefined : apiKey.trim(),
      cap5hTokens: Number(cap5h) > 0 ? Number(cap5h) : 0,
    });
    setSaving(false);
    if (!res.ok) {
      setError(res.error || 'Could not save account.');
      return;
    }
    setName('');
    setApiKey('');
    setEmailHint('');
    setCap5h('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="connect-account-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#262626] bg-[#141414] p-6 space-y-5 claude-slide-up">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="connect-account-title" className="text-lg font-semibold text-[#F5F5F5]">
              Connect Provider Account
            </h2>
            <p className="mt-0.5 text-xs text-[#A1A1AA]">
              Stored encrypted strictly on your device — never logged or shared.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-[#A1A1AA] hover:bg-[#1C1C1C] hover:text-[#F5F5F5] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
          <div className="space-y-1.5">
            <label htmlFor="provider-pick" className="block text-xs font-medium text-[#A1A1AA]">
              Provider
            </label>
            <select
              id="provider-pick"
              value={group}
              onChange={(e) => handleGroupChange(e.target.value as ProviderGroupId)}
              className="w-full rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-sm text-[#F5F5F5] focus:border-[#D97757]/60 focus:outline-none"
            >
              {selectable.map((p) => (
                <option key={p.group} value={p.group}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="acc-name" className="block text-xs font-medium text-[#A1A1AA]">
                Nickname
              </label>
              <input
                id="acc-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={`${activeMeta.label} #${existingCount + 1}`}
                className="w-full rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-sm text-[#F5F5F5] placeholder:text-[#52525B] focus:border-[#D97757]/60 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="acc-model" className="block text-xs font-medium text-[#A1A1AA]">
                Model
              </label>
              <input
                id="acc-model"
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
              type="url"
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
              placeholder={activeMeta.placeholder}
              className="w-full rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-xs text-[#F5F5F5] placeholder:text-[#52525B] focus:border-[#D97757]/60 focus:outline-none"
            />
          </div>

          {!activeMeta.isLocal && (
            <div className="space-y-1.5">
              <label htmlFor="acc-key" className="block text-xs font-medium text-[#A1A1AA]">
                Access Key
              </label>
              <input
                id="acc-key"
                type="password"
                autoComplete="off"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Encrypted locally on your device"
                className="w-full rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-sm text-[#F5F5F5] placeholder:text-[#52525B] focus:border-[#D97757]/60 focus:outline-none"
              />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="acc-hint" className="block text-xs font-medium text-[#A1A1AA]">
                Note / Email (optional)
              </label>
              <input
                id="acc-hint"
                type="text"
                value={emailHint}
                onChange={(e) => setEmailHint(e.target.value)}
                placeholder="e.g. Work account"
                className="w-full rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-xs text-[#F5F5F5] placeholder:text-[#52525B] focus:border-[#D97757]/60 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="acc-cap" className="block text-xs font-medium text-[#A1A1AA]">
                5h Limit (optional)
              </label>
              <input
                id="acc-cap"
                type="number"
                min={0}
                value={cap5h}
                onChange={(e) => setCap5h(e.target.value)}
                placeholder="Auto from server"
                className="w-full rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-xs text-[#F5F5F5] placeholder:text-[#52525B] focus:border-[#D97757]/60 focus:outline-none"
              />
            </div>
          </div>

          {error && (
            <p role="alert" className="text-xs text-amber-400">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 pt-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] text-[#71717A]">
              <Lock className="h-3 w-3 text-[#10B981]" />
              Saved encrypted locally
            </span>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[#D97757] px-4 py-2 text-xs font-semibold text-[#0A0A0A] hover:bg-[#E28567] disabled:opacity-60 transition-colors cursor-pointer"
            >
              {saving ? 'Encrypting…' : 'Connect Account'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
