export interface SkillSourceLink {
  url: string;
  title?: string;
}

export interface ScoutedSkill {
  id: string;
  name: string;
  domain: string;
  summary: string;
  bestPractices: string[];
  source: string;
  sourceUrls: SkillSourceLink[];
  pinned: boolean;
  enabled: boolean;
  origin: 'web-grounded' | 'url-import' | 'custom';
  createdAt: number;
}

export interface LiveScoutResult {
  skill?: ScoutedSkill;
  latencyMs?: number;
  error?: string;
}

/**
 * Real live Skill Scout powered by server-side Gemini Search Grounding (/api/scout).
 * Returns ZERO canned or mock results — propagates real errors honestly.
 */
export async function scoutLiveSkillsFromWeb(query: string): Promise<LiveScoutResult> {
  const clean = query.trim();
  if (!clean) {
    return { error: 'Enter a topic or build request to search live web best practices.' };
  }

  try {
    const res = await fetch('/api/scout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: clean }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      summary?: string;
      sources?: SkillSourceLink[];
      latencyMs?: number;
      error?: string;
    };

    if (!res.ok || !data.ok) {
      return { error: data.error || `Live web search failed (HTTP ${res.status}).` };
    }

    const summaryText = (data.summary ?? '').trim();
    const lines = summaryText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    const bullets = lines
      .filter((l) => l.startsWith('- ') || l.startsWith('* ') || /^\d+\.\s+/.test(l))
      .map((l) => l.replace(/^([-*]|\d+\.)\s+/, '').trim())
      .slice(0, 5);

    const headline =
      lines.find((l) => !l.startsWith('-') && !l.startsWith('*') && !/^\d+\./.test(l))?.slice(0, 140) ??
      summaryText.slice(0, 140);

    const titleTopic = clean.length > 42 ? `${clean.slice(0, 42)}…` : clean;
    const sources = (data.sources ?? []).filter((s) => /^https?:\/\//i.test(s.url));

    return {
      latencyMs: data.latencyMs,
      skill: {
        id: `web-${Date.now().toString(36)}`,
        name: `Web Research: ${titleTopic}`,
        domain: 'Live Web Search',
        summary: headline || 'Grounded summary fetched live from the web.',
        bestPractices: bullets.length > 0 ? bullets : [summaryText.slice(0, 220)],
        source: sources.length > 0 ? `${sources.length} live web source${sources.length === 1 ? '' : 's'}` : 'Live Web Search',
        sourceUrls: sources,
        pinned: false,
        enabled: true,
        origin: 'web-grounded',
        createdAt: Date.now(),
      },
    };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : 'Unable to reach live web search service.',
    };
  }
}

/**
 * Fetches and parses a real SKILL.md guide from a user-supplied HTTPS URL.
 */
export async function importSkillFromUrl(rawUrl: string): Promise<{ skill?: ScoutedSkill; error?: string }> {
  const trimmed = rawUrl.trim();
  if (!/^https:\/\//i.test(trimmed)) {
    return { error: 'Provide an https:// link to a Markdown skill guide.' };
  }
  try {
    const res = await fetch('/api/skills/fetch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: trimmed }),
    });
    const data = (await res.json()) as { ok?: boolean; content?: string; url?: string; error?: string };
    if (!res.ok || !data.ok || !data.content) {
      return { error: data.error || `Could not download guide (HTTP ${res.status}).` };
    }
    const parsed = parseFriendlySkillMarkdown(data.content);
    if (!parsed.skill) return parsed;
    return {
      skill: {
        ...parsed.skill,
        origin: 'url-import',
        source: new URL(data.url ?? trimmed).hostname,
        sourceUrls: [{ url: data.url ?? trimmed, title: parsed.skill.name }],
      },
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Failed to fetch skill URL.' };
  }
}

export function parseFriendlySkillMarkdown(raw: string): {
  skill?: ScoutedSkill;
  error?: string;
} {
  const clean = raw.trim();
  if (!clean) {
    return { error: 'Paste a skill guide or SKILL.md text to attach it.' };
  }
  const heading = clean.match(/^#\s+(.+)$/m)?.[1]?.trim();
  const frontName = clean.match(/^name:\s*(.+)$/im)?.[1]?.trim().replace(/^["']|["']$/g, '');
  const name = frontName || heading;
  if (!name) {
    return { error: 'Add a "# Title" line or "name: Your Skill" at the top.' };
  }
  const bullets = clean
    .split('\n')
    .filter((l) => l.trim().startsWith('- ') || l.trim().startsWith('* '))
    .map((l) => l.trim().slice(2).trim())
    .slice(0, 6);
  const firstText = clean
    .split('\n')
    .find((l) => l.trim() && !l.trim().startsWith('#') && !l.trim().startsWith('---') && !l.includes(':'));

  return {
    skill: {
      id: `custom-${Date.now().toString(36)}`,
      name,
      domain: 'Custom Skill',
      summary: firstText?.trim().slice(0, 140) || 'Custom guide attached to your agents.',
      bestPractices: bullets.length > 0 ? bullets : ['Included in every prompt sent to your agents.'],
      source: 'Your SKILL.md',
      sourceUrls: [],
      pinned: true,
      enabled: true,
      origin: 'custom',
      createdAt: Date.now(),
    },
  };
}
