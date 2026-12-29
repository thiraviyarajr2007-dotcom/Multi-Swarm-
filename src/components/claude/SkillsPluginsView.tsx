import { FormEvent, useState } from 'react';
import {
  Compass,
  ExternalLink,
  Layers,
  Link2,
  Pin,
  Plus,
  RotateCcw,
  Trash2,
  Trophy,
  Zap,
} from 'lucide-react';
import { ScoutedSkill, parseFriendlySkillMarkdown } from '../../engine/skillScout';
import { ConnectedAccount } from '../../engine/quotaMath';
import {
  RoleOverrides,
  SWARM_PRESET_LABELS,
  SwarmExecutionPreset,
  SwarmRoleId,
} from '../../engine/roleDispatcher';
import { SimplePlugin } from '../../store/superAgentStore';

interface SkillsPluginsViewProps {
  accounts: ConnectedAccount[];
  swarmPreset: SwarmExecutionPreset;
  roleOverrides: RoleOverrides;
  skills: ScoutedSkill[];
  plugins: SimplePlugin[];
  serverGeminiConfigured: boolean | null;
  isScouting: boolean;
  onSetSwarmPreset: (preset: SwarmExecutionPreset) => void;
  onSetRoleOverride: (role: SwarmRoleId, accountId: string | null) => void;
  onClearRoleOverrides: () => void;
  onRunLiveScout: (query: string) => Promise<{ ok: boolean; error?: string }>;
  onImportUrl: (url: string) => Promise<{ ok: boolean; error?: string }>;
  onToggleSkillPin: (id: string) => void;
  onToggleSkillEnabled: (id: string) => void;
  onAddSkill: (skill: ScoutedSkill) => void;
  onRemoveSkill: (id: string) => void;
  onTogglePlugin: (id: string) => void;
}

const TEAM_ROLES: Array<{ id: SwarmRoleId; label: string; hint: string }> = [
  { id: 'architect', label: 'Lead Planner', hint: 'Strongest reasoning model for the shared plan.' },
  { id: 'scout', label: 'Web Research Guide', hint: 'Fast search-enabled model for up-to-date tips.' },
  { id: 'builder', label: 'Parallel Builders', hint: 'Fastest accounts running side-by-side lanes.' },
  { id: 'designer', label: 'Design & Motion Polisher', hint: 'Refines spacing, contrast, and responsive layout.' },
  { id: 'auditor', label: '2nd-AI Quality Checker', hint: 'Auto-uses a different provider from Builders.' },
  { id: 'verifier', label: 'Quick Fixer & Checker', hint: 'Handles final checks and quick patches.' },
];

const PRESET_CARDS: Array<{ id: SwarmExecutionPreset; icon: typeof Zap }> = [
  { id: 'max-free', icon: Zap },
  { id: 'balanced', icon: Layers },
  { id: 'quality-race', icon: Trophy },
];

export function SkillsPluginsView({
  accounts,
  swarmPreset,
  roleOverrides,
  skills,
  plugins,
  serverGeminiConfigured,
  isScouting,
  onSetSwarmPreset,
  onSetRoleOverride,
  onClearRoleOverrides,
  onRunLiveScout,
  onImportUrl,
  onToggleSkillPin,
  onToggleSkillEnabled,
  onAddSkill,
  onRemoveSkill,
  onTogglePlugin,
}: SkillsPluginsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [showPaste, setShowPaste] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleLiveSearch = async (e: FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) {
      setError('Enter a topic to search live best practices from the web.');
      return;
    }
    setError(null);
    const res = await onRunLiveScout(searchQuery.trim());
    if (!res.ok) setError(res.error || 'Live web search failed.');
    else setSearchQuery('');
  };

  const handleUrlImport = async (e: FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) {
      setError('Enter an https:// link to a Markdown guide.');
      return;
    }
    setError(null);
    const res = await onImportUrl(urlInput.trim());
    if (!res.ok) setError(res.error || 'Could not import skill URL.');
    else setUrlInput('');
  };

  const handleAddPaste = (e: FormEvent) => {
    e.preventDefault();
    const res = parseFriendlySkillMarkdown(draft);
    if (!res.skill) {
      setError(res.error || 'Could not read that guide.');
      return;
    }
    setError(null);
    onAddSkill(res.skill);
    setDraft('');
    setShowPaste(false);
  };

  const overrideCount = Object.keys(roleOverrides).length;

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F5F5F5]">Team &amp; Skills</h1>
          <p className="mt-1 text-sm text-[#A1A1AA]">
            Choose a 1-click team preset, assign specific accounts to any role, and attach live guides.
          </p>
        </div>

        <button
          type="button"
          data-testid="skill-upload"
          onClick={() => setShowPaste((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#F5F5F5] px-3.5 py-2 text-xs font-semibold text-[#0A0A0A] hover:bg-white transition-colors shrink-0 self-start sm:self-auto cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          Paste SKILL.md
        </button>
      </div>

      {/* Team Setup Presets */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#F5F5F5]">Team Setup Presets</h2>
          {overrideCount > 0 && (
            <button
              type="button"
              onClick={onClearRoleOverrides}
              className="inline-flex items-center gap-1 text-[11px] text-[#A1A1AA] hover:text-[#F5F5F5] cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              Reset custom roles ({overrideCount})
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {PRESET_CARDS.map(({ id, icon: Icon }) => {
            const meta = SWARM_PRESET_LABELS[id];
            const active = swarmPreset === id;
            const presetTestId =
              id === 'max-free' ? 'preset-max-free' : id === 'balanced' ? 'preset-hyper-swarm' : 'preset-best-of-n';
            return (
              <button
                key={id}
                type="button"
                data-testid={presetTestId}
                onClick={() => onSetSwarmPreset(id)}
                className={`rounded-2xl border p-4 text-left transition-colors cursor-pointer space-y-1.5 ${
                  active
                    ? 'border-[#D97757]/60 bg-[#D97757]/10'
                    : 'border-[#262626] bg-[#141414] hover:border-[#3A3A3A]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#F5F5F5]">
                    <Icon className={`h-4 w-4 ${active ? 'text-[#D97757]' : 'text-[#A1A1AA]'}`} />
                    {meta.label}
                  </span>
                  {active && <span className="text-[10px] font-semibold text-[#D97757]">Active</span>}
                </div>
                <p className="text-xs leading-relaxed text-[#A1A1AA]">{meta.description}</p>
              </button>
            );
          })}
        </div>

        {/* Manual Role Override Selectors */}
        <div className="rounded-2xl border border-[#262626] bg-[#141414] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#F5F5F5]">Custom Role Mapping</h3>
              <p className="text-xs text-[#71717A]">
                Leave any role on Automatic to let QuantaPool pick the healthiest, fastest account dynamically.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {TEAM_ROLES.map((role) => (
              <div key={role.id} className="space-y-1">
                <label htmlFor={`role-${role.id}`} className="block text-xs font-medium text-[#F5F5F5]">
                  {role.label}
                </label>
                <select
                  id={`role-${role.id}`}
                  data-testid={`role-select-${role.id}`}
                  value={roleOverrides[role.id] ?? ''}
                  onChange={(e) => onSetRoleOverride(role.id, e.target.value || null)}
                  className="w-full rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-xs text-[#F5F5F5] focus:border-[#D97757]/60 focus:outline-none"
                >
                  <option value="">Automatic (Preset)</option>
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} ({acc.groupLabel})
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-[#71717A]">{role.hint}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Live Web Search + HTTPS Import */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <form onSubmit={handleLiveSearch} className="rounded-2xl border border-[#262626] bg-[#141414] p-4 space-y-2.5">
          <label htmlFor="scout-query" className="inline-flex items-center gap-1.5 text-xs font-medium text-[#D97757]">
            <Compass className="h-3.5 w-3.5" />
            Live Web Skill Scout
          </label>
          <div className="flex gap-2">
            <input
              id="scout-query"
              data-testid="skill-scout-input"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="e.g. accessible React forms"
              disabled={!serverGeminiConfigured}
              className="flex-1 rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-xs text-[#F5F5F5] placeholder:text-[#71717A] focus:border-[#D97757]/60 focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              data-testid="skill-scout-submit"
              disabled={isScouting || !serverGeminiConfigured}
              className="rounded-xl bg-[#D97757] px-3.5 py-2 text-xs font-semibold text-[#0A0A0A] hover:bg-[#E28567] disabled:opacity-45 cursor-pointer"
            >
              {isScouting ? 'Searching…' : 'Search'}
            </button>
          </div>
          {!serverGeminiConfigured && (
            <p className="text-[11px] text-[#71717A]">Requires server Gemini key in Settings &gt; Secrets.</p>
          )}
        </form>

        <form onSubmit={handleUrlImport} className="rounded-2xl border border-[#262626] bg-[#141414] p-4 space-y-2.5">
          <label htmlFor="skill-url" className="inline-flex items-center gap-1.5 text-xs font-medium text-[#A1A1AA]">
            <Link2 className="h-3.5 w-3.5" />
            Import Guide from HTTPS URL
          </label>
          <div className="flex gap-2">
            <input
              id="skill-url"
              data-testid="skill-url-input"
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://raw.githubusercontent.com/…/SKILL.md"
              className="flex-1 rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-xs text-[#F5F5F5] placeholder:text-[#71717A] focus:border-[#D97757]/60 focus:outline-none"
            />
            <button
              type="submit"
              data-testid="skill-url-submit"
              disabled={isScouting}
              className="rounded-xl border border-[#262626] bg-[#1C1C1C] px-3.5 py-2 text-xs font-medium text-[#F5F5F5] hover:border-[#3A3A3A] disabled:opacity-45 cursor-pointer"
            >
              Import
            </button>
          </div>
        </form>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-300">
          {error}
        </p>
      )}

      {showPaste && (
        <form onSubmit={handleAddPaste} className="rounded-2xl border border-[#D97757]/40 bg-[#141414] p-5 space-y-3 claude-slide-up">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#F5F5F5]">Paste or Upload a SKILL.md Guide</h2>
            <div className="flex items-center gap-3">
              <label className="text-[11px] font-medium text-[#D97757] hover:underline cursor-pointer">
                Choose .md file
                <input
                  type="file"
                  accept=".md,.markdown,.txt"
                  data-testid="skill-file-input"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    void file.text().then((content) => setDraft(content));
                  }}
                />
              </label>
              <button
                type="button"
                onClick={() => setShowPaste(false)}
                className="text-xs text-[#A1A1AA] hover:text-[#F5F5F5] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
          <textarea
            rows={5}
            data-testid="skill-paste-textarea"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={'# My Coding Rules\nShort summary\n- Keep components focused\n- Always handle empty states'}
            className="w-full rounded-xl border border-[#262626] bg-[#0A0A0A] p-3 font-mono text-xs text-[#F5F5F5] placeholder:text-[#52525B] focus:border-[#D97757]/60 focus:outline-none"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              data-testid="skill-paste-save"
              className="rounded-xl bg-[#D97757] px-4 py-2 text-xs font-semibold text-[#0A0A0A] hover:bg-[#E28567] cursor-pointer"
            >
              Save Skill
            </button>
          </div>
        </form>
      )}

      {/* Skill Library */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[#F5F5F5]">
          Attached Skills ({skills.filter((k) => k.enabled).length} active)
        </h2>

        {skills.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#262626] bg-[#0F0F0F] px-6 py-10 text-center space-y-1.5">
            <p className="text-sm font-medium text-[#F5F5F5]">No skills attached yet</p>
            <p className="text-xs text-[#71717A]">
              Search the web above, import a real Markdown URL, or paste your own SKILL.md guide.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {skills.map((skill) => (
              <article
                key={skill.id}
                className="flex flex-col rounded-2xl border border-[#262626] bg-[#141414] p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[10px] font-medium text-[#D97757]">{skill.domain}</p>
                    <h3 className="text-sm font-semibold text-[#F5F5F5] leading-snug">{skill.name}</h3>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onToggleSkillPin(skill.id)}
                      aria-label={skill.pinned ? `Unpin ${skill.name}` : `Pin ${skill.name}`}
                      className={`rounded-md p-1 cursor-pointer ${
                        skill.pinned ? 'text-[#D97757]' : 'text-[#52525B] hover:text-[#A1A1AA]'
                      }`}
                    >
                      <Pin className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveSkill(skill.id)}
                      aria-label={`Remove ${skill.name}`}
                      className="rounded-md p-1 text-[#52525B] hover:text-amber-400 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <p className="text-xs text-[#A1A1AA] leading-relaxed">{skill.summary}</p>

                <ul className="space-y-1 text-[11px] text-[#D4D4D8] flex-1">
                  {skill.bestPractices.map((bp, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[#10B981]" />
                      <span>{bp}</span>
                    </li>
                  ))}
                </ul>

                {skill.sourceUrls.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {skill.sourceUrls.slice(0, 3).map((src) => (
                      <a
                        key={src.url}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-[#262626] bg-[#0A0A0A] px-2 py-0.5 text-[10px] text-[#A1A1AA] hover:text-[#F5F5F5]"
                      >
                        <ExternalLink className="h-2.5 w-2.5" />
                        {src.title ? src.title.slice(0, 20) : new URL(src.url).hostname}
                      </a>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between border-t border-[#262626] pt-2.5">
                  <span className="text-[10px] text-[#71717A]">{skill.source}</span>
                  <button
                    type="button"
                    onClick={() => onToggleSkillEnabled(skill.id)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                      skill.enabled ? 'bg-[#10B981]/15 text-[#10B981]' : 'bg-[#262626] text-[#A1A1AA]'
                    }`}
                  >
                    {skill.enabled ? 'On' : 'Off'}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Plugin Switches */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[#F5F5F5]">Workspace Plugin Switches</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {plugins.map((plg) => (
            <div
              key={plg.id}
              className="flex items-center justify-between gap-4 rounded-2xl border border-[#262626] bg-[#141414] p-4"
            >
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-semibold text-[#F5F5F5]">{plg.name}</p>
                <p className="text-xs text-[#A1A1AA]">{plg.description}</p>
                <p className="text-[11px] text-[#10B981]">{plg.privacyNote}</p>
              </div>
              <button
                type="button"
                role="switch"
                data-testid={`plugin-switch-${plg.id}`}
                aria-checked={plg.enabled}
                onClick={() => onTogglePlugin(plg.id)}
                className={`shrink-0 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  plg.enabled
                    ? 'border-[#10B981]/40 bg-[#10B981]/15 text-[#10B981]'
                    : 'border-[#262626] bg-[#1C1C1C] text-[#A1A1AA]'
                }`}
              >
                {plg.enabled ? 'On' : 'Off'}
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
