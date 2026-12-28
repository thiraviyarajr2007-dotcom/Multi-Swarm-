import {
  LifecycleHookEvent,
  LifecycleHookRule,
  McpPlugin,
  PluginCapabilityScope,
  SkillPack,
  SlashCommandId,
  SwarmSkillId,
} from '../types/swarm';

export interface CapabilityCheckResult {
  allowed: boolean;
  reason: string;
}

const VALID_SWARM_SKILLS: SwarmSkillId[] = [
  'architect',
  'turbo-coder',
  'ui-ux',
  'debugger-security',
  'test-refactor',
  'context-docs',
];

const VALID_SLASH: SlashCommandId[] = [
  '/review',
  '/refactor',
  '/secure',
  '/architect',
  '/diff',
  '/test',
];

/**
 * Zero-trust capability gate ensuring plugins can never read credentials or escalate privileges.
 */
export function checkPluginCapability(
  plugin: McpPlugin,
  requiredScope: PluginCapabilityScope | 'secrets:read'
): CapabilityCheckResult {
  if (!plugin.enabled || plugin.health === 'blocked') {
    return { allowed: false, reason: `${plugin.name} is disabled or blocked by sandbox policy.` };
  }
  if (requiredScope === 'secrets:read') {
    return { allowed: false, reason: `Sandbox denied credential access on ${plugin.name} (secrets:denied).` };
  }
  if (requiredScope === 'exec:sandbox' && plugin.scopes.includes('exec:blocked')) {
    return { allowed: false, reason: `Execution blocked on ${plugin.name} (exec:blocked).` };
  }
  if (requiredScope === 'net:egress' && plugin.scopes.includes('net:none')) {
    return { allowed: false, reason: `Network egress disabled on ${plugin.name} (net:none).` };
  }
  if (!plugin.scopes.includes(requiredScope)) {
    return { allowed: false, reason: `${plugin.name} lacks required scope "${requiredScope}".` };
  }
  return { allowed: true, reason: `Allowed under sandbox scope "${requiredScope}".` };
}

/**
 * Toggles mutually exclusive capability pairs safely while keeping secrets:denied locked.
 */
export function togglePluginScopeSafe(
  scopes: PluginCapabilityScope[],
  target: PluginCapabilityScope
): PluginCapabilityScope[] {
  if (target === 'secrets:denied') {
    // Hard invariant: plugins can never opt out of secrets:denied
    return scopes.includes('secrets:denied') ? scopes : [...scopes, 'secrets:denied'];
  }
  const set = new Set<PluginCapabilityScope>(scopes);
  if (set.has(target)) {
    set.delete(target);
    if (target === 'net:egress') set.add('net:none');
    if (target === 'exec:sandbox') set.add('exec:blocked');
  } else {
    set.add(target);
    if (target === 'net:egress') set.delete('net:none');
    if (target === 'net:none') set.delete('net:egress');
    if (target === 'exec:sandbox') set.delete('exec:blocked');
    if (target === 'exec:blocked') set.delete('exec:sandbox');
  }
  set.add('secrets:denied');
  return Array.from(set);
}

/**
 * Parses a pasted or dropped SKILL.md pack (optional YAML frontmatter + Markdown body).
 */
export function parseSkillMarkdown(rawMarkdown: string): { pack?: SkillPack; error?: string } {
  const trimmed = rawMarkdown.trim();
  if (!trimmed) {
    return { error: 'Paste a SKILL.md definition with a title and instructions.' };
  }

  let name = '';
  let description = '';
  let boundSkillId: SwarmSkillId = 'turbo-coder';
  let slashCommand: SlashCommandId | undefined;
  let version = '1.0.0';
  let body = trimmed;

  const fmMatch = trimmed.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (fmMatch) {
    const fmLines = fmMatch[1].split('\n');
    body = fmMatch[2].trim();
    for (const line of fmLines) {
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const key = line.slice(0, colonIdx).trim().toLowerCase();
      const val = line.slice(colonIdx + 1).trim().replace(/^["']|["']$/g, '');
      if (key === 'name') name = val;
      if (key === 'description') description = val;
      if (key === 'version' && val) version = val;
      if (key === 'agent' || key === 'skill') {
        if (VALID_SWARM_SKILLS.includes(val as SwarmSkillId)) {
          boundSkillId = val as SwarmSkillId;
        }
      }
      if (key === 'slash' || key === 'command') {
        if (VALID_SLASH.includes(val as SlashCommandId)) {
          slashCommand = val as SlashCommandId;
        }
      }
    }
  }

  if (!name) {
    const headingMatch = body.match(/^#\s+(.+)$/m);
    if (headingMatch) name = headingMatch[1].trim();
  }
  if (!name) {
    return { error: 'Include either `name: ...` in frontmatter or a `# Title` heading.' };
  }
  if (!description) {
    description = body.split('\n').find((l) => l.trim() && !l.trim().startsWith('#'))?.trim().slice(0, 110)
      ?? 'Custom hot-plugged SKILL.md pack.';
  }

  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 36);

  return {
    pack: {
      id: `skill-${slug}-${Date.now().toString(36)}`,
      name,
      slug,
      description,
      boundSkillId,
      slashCommand,
      enabled: true,
      builtIn: false,
      instructions: body || `# ${name}\nFollow best practices.`,
      sourceLabel: 'Imported SKILL.md',
      version,
    },
  };
}

/**
 * Evaluates active Lifecycle Hooks for a given execution phase.
 */
export function executeHooksForEvent(
  hooks: LifecycleHookRule[],
  plugins: McpPlugin[],
  event: LifecycleHookEvent
): string[] {
  const active = hooks.filter((h) => h.enabled && h.event === event);
  const pluginMap = new Map(plugins.map((p) => [p.id, p]));
  return active
    .filter((h) => {
      const plugin = pluginMap.get(h.pluginId);
      return !plugin || (plugin.enabled && plugin.health !== 'blocked');
    })
    .map((h) => `${h.event}:${h.label}`);
}
