export type FriendlyWorkerRole = 'planner' | 'builder' | 'designer' | 'reviewer';

export interface PlanChecklistItem {
  id: string;
  tier: 'core' | 'smart-upgrade';
  label: string;
  benefit: string;
}

export interface SuperPlan {
  headline: string;
  items: PlanChecklistItem[];
}

export const WORKER_ROLE_LABELS: Record<
  FriendlyWorkerRole,
  { name: string; subtitle: string; colorClass: string; barClass: string; systemInstruction: string }
> = {
  planner: {
    name: 'Master Planner',
    subtitle: 'Turns simple ideas into core + smart upgrades',
    colorClass: 'text-[#D97757]',
    barClass: 'bg-[#D97757]',
    systemInstruction:
      'You are the Master Planner. Produce a concise JSON object with key "items" (array of 4 objects: tier "core"|"smart-upgrade", label, benefit). First item is core, next 3 are practical polish upgrades the user would love. Keep copy plain and jargon-free.',
  },
  builder: {
    name: 'Lightning Builder',
    subtitle: 'Writes clean, minimal code changes',
    colorClass: 'text-amber-400',
    barClass: 'bg-amber-400',
    systemInstruction:
      'You are the Lightning Builder. Output concise, production-ready code or modular implementation steps directly solving the user request. Keep explanations crisp and avoid fluff.',
  },
  designer: {
    name: 'Design & Motion Polisher',
    subtitle: 'Refines spacing, contrast & responsive feel',
    colorClass: 'text-emerald-400',
    barClass: 'bg-emerald-400',
    systemInstruction:
      'You are the Design & Motion Polisher. Focus on clean visual hierarchy, accessible contrast, smooth low-cost CSS animations, mobile layout, and empty/loading/error states. Keep it brief and actionable.',
  },
  reviewer: {
    name: 'Cross-Check Reviewer',
    subtitle: 'Independent second check for bugs & safety',
    colorClass: 'text-zinc-200',
    barClass: 'bg-zinc-300',
    systemInstruction:
      'You are the Cross-Check Reviewer. Perform a concise safety, edge-case, and reliability checklist reviewing the planned approach. Flag any real risks clearly in plain language.',
  },
};

export const PLANNER_JSON_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          tier: { type: 'string' },
          label: { type: 'string' },
          benefit: { type: 'string' },
        },
        required: ['tier', 'label', 'benefit'],
      },
    },
  },
  required: ['items'],
};

/**
 * Parses real structured JSON or markdown bullet output from a live Master Planner model call.
 * Returns null if the model response is empty or unparseable (never injects fake items).
 */
export function parseRealPlannerOutput(rawText: string): SuperPlan | null {
  const clean = rawText.trim();
  if (!clean) return null;

  // Attempt strict JSON parse first (or extract fenced JSON block)
  const jsonCandidate = clean.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim() ?? clean;
  try {
    const parsed = JSON.parse(jsonCandidate) as {
      items?: Array<{ tier?: string; label?: string; benefit?: string }>;
    };
    if (Array.isArray(parsed.items) && parsed.items.length > 0) {
      const items: PlanChecklistItem[] = parsed.items
        .filter((it) => typeof it.label === 'string' && it.label.trim().length > 0)
        .slice(0, 6)
        .map((it, idx) => ({
          id: `plan-${idx + 1}`,
          tier: it.tier === 'core' || idx === 0 ? 'core' : 'smart-upgrade',
          label: it.label!.trim(),
          benefit: typeof it.benefit === 'string' ? it.benefit.trim() : '',
        }));
      if (items.length > 0) {
        return { headline: 'Smart Plan (Core + Upgrades)', items };
      }
    }
  } catch {
    // Fall through to real markdown line extraction
  }

  const lines = clean
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- ') || l.startsWith('* ') || /^\d+\.\s+/.test(l))
    .map((l) => l.replace(/^([-*]|\d+\.)\s+/, '').trim())
    .slice(0, 5);

  if (lines.length === 0) return null;

  return {
    headline: 'Smart Plan (Core + Upgrades)',
    items: lines.map((line, idx) => ({
      id: `plan-${idx + 1}`,
      tier: idx === 0 ? 'core' : 'smart-upgrade',
      label: line,
      benefit: '',
    })),
  };
}
