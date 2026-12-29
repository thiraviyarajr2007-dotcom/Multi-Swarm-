/**
 * Canonical 7-Layer Multi-Swarm Architecture Registry.
 * Defines strict layer contracts, required capability tiers, reservation quotas,
 * cross-vendor diversity enforcement, and fallback chains.
 * Zero mock data — all slots bind strictly to real user-connected accounts at runtime.
 */

export type LayerId = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type LayerCapabilityTier =
  | 'local'
  | 'reasoning'
  | 'search-context'
  | 'fast-bulk'
  | 'audit-cross-vendor'
  | 'supervisor';

export type ExecutionComplexityProfile = 'quick-fix' | 'feature-build' | 'full-project';

export type LayerOverrides = Partial<Record<LayerId, string>>;

export interface LayerAgentContract {
  id: string;
  name: string;
  friendlyLabel: string;
  roleDescription: string;
  requiredTier: LayerCapabilityTier;
  fallbackTiers: LayerCapabilityTier[];
  maxConcurrentLanes: number;
  enforceCrossVendorFromLayer?: LayerId;
}

export interface SwarmLayerDefinition {
  id: LayerId;
  slug: string;
  title: string;
  friendlyTitle: string;
  subtitle: string;
  alwaysActive: boolean;
  isLocalOnly: boolean;
  isParallel: boolean;
  supportsBestOfNRace: boolean;
  /** Minimum capacity percentage reserved exclusively for this layer on top reasoning accounts. */
  reservedCapacityPct: number;
  /** If true, this layer must avoid using provider families assigned to enforceCrossVendorFromLayer. */
  enforceCrossVendorFromLayer?: LayerId;
  /** Ordered list of capability tiers to fall back across when primary slots are unavailable. */
  defaultFallbackOrder: LayerCapabilityTier[];
  /** Allows user manual account override dropdown in Team & Skills. */
  allowsAccountOverride: boolean;
  agents: LayerAgentContract[];
}

export const RESERVED_REASONING_FLOOR_PCT = 25; // Keep 20-30% reserved strictly for Layers 1, 3, and 5
export const LAYER_1_RESERVED_PCT = 30;

export const SWARM_LAYERS: readonly SwarmLayerDefinition[] = [
  {
    id: 0,
    slug: 'security-intake',
    title: 'Security & Intake (Local)',
    friendlyTitle: 'Privacy & Project Map',
    subtitle: 'Runs on your device first — hides private keys and builds a fast project map before any AI call.',
    alwaysActive: true,
    isLocalOnly: true,
    isParallel: true,
    supportsBestOfNRace: false,
    reservedCapacityPct: 0,
    defaultFallbackOrder: ['local'],
    allowsAccountOverride: false,
    agents: [
      {
        id: 'privacy-guard-agent',
        name: 'PrivacyGuardAgent',
        friendlyLabel: 'Privacy Shield',
        roleDescription: 'Redacts passwords, API keys, tokens, and secrets strictly on-device.',
        requiredTier: 'local',
        fallbackTiers: [],
        maxConcurrentLanes: 1,
      },
      {
        id: 'fast-repo-mapper',
        name: 'FastRepoMapper',
        friendlyLabel: 'Project Mapper',
        roleDescription: 'Maintains a compact in-memory project map so agents never waste tokens re-reading files.',
        requiredTier: 'local',
        fallbackTiers: [],
        maxConcurrentLanes: 1,
      },
    ],
  },
  {
    id: 1,
    slug: 'control-plane',
    title: 'Always-On Control Plane',
    friendlyTitle: 'Team Director',
    subtitle: 'Always active on your strongest connected reasoning account with a dedicated reserved slot.',
    alwaysActive: true,
    isLocalOnly: false,
    isParallel: false,
    supportsBestOfNRace: false,
    reservedCapacityPct: LAYER_1_RESERVED_PCT,
    defaultFallbackOrder: ['reasoning', 'search-context', 'fast-bulk'],
    allowsAccountOverride: true,
    agents: [
      {
        id: 'master-layer-director',
        name: 'MasterLayerDirector',
        friendlyLabel: 'Team Director',
        roleDescription:
          'Picks the right layers for each request, upgrades your goal 2–3x, re-routes failing layers live, and gates final quality.',
        requiredTier: 'reasoning',
        fallbackTiers: ['search-context', 'fast-bulk'],
        maxConcurrentLanes: 1,
      },
    ],
  },
  {
    id: 2,
    slug: 'skill-context',
    title: 'Skill & Context',
    friendlyTitle: 'Research & Guides',
    subtitle: 'Pulls live best practices from the web and attaches your local SKILL.md guides and safe plugins.',
    alwaysActive: false,
    isLocalOnly: false,
    isParallel: true,
    supportsBestOfNRace: false,
    reservedCapacityPct: 0,
    defaultFallbackOrder: ['search-context', 'reasoning', 'fast-bulk'],
    allowsAccountOverride: true,
    agents: [
      {
        id: 'skill-scout-agent',
        name: 'SkillScoutAgent',
        friendlyLabel: 'Web Research Guide',
        roleDescription: 'Fetches fresh, search-grounded documentation and engineering tips.',
        requiredTier: 'search-context',
        fallbackTiers: ['reasoning', 'fast-bulk'],
        maxConcurrentLanes: 1,
      },
      {
        id: 'plugin-binder',
        name: 'PluginBinder',
        friendlyLabel: 'Guide & Plugin Binder',
        roleDescription: 'Attaches local SKILL.md guides and sandboxed workspace plugins without exposing secrets.',
        requiredTier: 'local',
        fallbackTiers: [],
        maxConcurrentLanes: 1,
      },
    ],
  },
  {
    id: 3,
    slug: 'contract-lock',
    title: 'Contract Lock',
    friendlyTitle: 'Shared Plan & Structure',
    subtitle: 'Locks shared types, design tokens, and non-overlapping file ownership before builders launch.',
    alwaysActive: false,
    isLocalOnly: false,
    isParallel: false,
    supportsBestOfNRace: true,
    reservedCapacityPct: RESERVED_REASONING_FLOOR_PCT,
    defaultFallbackOrder: ['reasoning', 'search-context', 'fast-bulk'],
    allowsAccountOverride: true,
    agents: [
      {
        id: 'chief-architect',
        name: 'ChiefArchitect',
        friendlyLabel: 'Lead Planner',
        roleDescription: 'Splits the work into clean, disjoint tasks with locked shared types (supports Best-of-N Race).',
        requiredTier: 'reasoning',
        fallbackTiers: ['search-context', 'fast-bulk'],
        maxConcurrentLanes: 3,
      },
      {
        id: 'design-systems-lead',
        name: 'DesignSystemsLead',
        friendlyLabel: 'Design Lead',
        roleDescription: 'Locks clean dark-mode spacing, contrast, and responsive layout expectations.',
        requiredTier: 'reasoning',
        fallbackTiers: ['search-context', 'fast-bulk'],
        maxConcurrentLanes: 1,
      },
    ],
  },
  {
    id: 4,
    slug: 'parallel-build',
    title: 'Parallel Build Swarm',
    friendlyTitle: 'Parallel Builders',
    subtitle: 'Runs 1–15 side-by-side coding lanes ranked live by measured speed across your fast accounts.',
    alwaysActive: false,
    isLocalOnly: false,
    isParallel: true,
    supportsBestOfNRace: false,
    reservedCapacityPct: 0,
    defaultFallbackOrder: ['fast-bulk', 'search-context', 'reasoning'],
    allowsAccountOverride: true,
    agents: [
      {
        id: 'turbo-builders',
        name: 'TurboBuilders',
        friendlyLabel: 'Fast Builders',
        roleDescription: 'Implements assigned non-overlapping files concurrently across fast pools.',
        requiredTier: 'fast-bulk',
        fallbackTiers: ['search-context', 'reasoning'],
        maxConcurrentLanes: 15,
      },
      {
        id: 'ui-polisher',
        name: 'UIPolisher',
        friendlyLabel: 'Design & Motion Polisher',
        roleDescription: 'Refines responsive spacing, keyboard accessibility, and calm animations.',
        requiredTier: 'fast-bulk',
        fallbackTiers: ['search-context', 'reasoning'],
        maxConcurrentLanes: 2,
      },
      {
        id: 'state-integrator',
        name: 'StateIntegrator',
        friendlyLabel: 'State Connector',
        roleDescription: 'Connects shared types and state updates cleanly without file collisions.',
        requiredTier: 'fast-bulk',
        fallbackTiers: ['search-context', 'reasoning'],
        maxConcurrentLanes: 2,
      },
    ],
  },
  {
    id: 5,
    slug: 'audit-self-heal',
    title: 'Adversarial Audit & Self-Heal',
    friendlyTitle: '2nd-AI Quality Check',
    subtitle: 'Always picks a different AI provider from your Builders to catch bugs and auto-fix critical issues.',
    alwaysActive: false,
    isLocalOnly: false,
    isParallel: true,
    supportsBestOfNRace: false,
    reservedCapacityPct: RESERVED_REASONING_FLOOR_PCT,
    enforceCrossVendorFromLayer: 4,
    defaultFallbackOrder: ['audit-cross-vendor', 'reasoning', 'search-context', 'fast-bulk'],
    allowsAccountOverride: true,
    agents: [
      {
        id: 'cross-provider-auditor',
        name: 'CrossProviderAuditor',
        friendlyLabel: '2nd-AI Checker',
        roleDescription: 'Reviews outputs from a separate AI provider family to avoid blind spots.',
        requiredTier: 'audit-cross-vendor',
        fallbackTiers: ['reasoning', 'search-context', 'fast-bulk'],
        maxConcurrentLanes: 2,
        enforceCrossVendorFromLayer: 4,
      },
      {
        id: 'verification-runner',
        name: 'VerificationRunner',
        friendlyLabel: 'Check Runner',
        roleDescription: 'Confirms structure, safety, and contract integrity before final delivery.',
        requiredTier: 'supervisor',
        fallbackTiers: ['fast-bulk', 'reasoning'],
        maxConcurrentLanes: 1,
      },
      {
        id: 'micro-fixers',
        name: 'MicroFixers',
        friendlyLabel: 'Quick Fixers',
        roleDescription: 'Patches up to 2 critical findings in parallel without disturbing working code.',
        requiredTier: 'fast-bulk',
        fallbackTiers: ['reasoning'],
        maxConcurrentLanes: 2,
      },
    ],
  },
  {
    id: 6,
    slug: 'pool-safety-delivery',
    title: 'Pool, Safety & Delivery',
    friendlyTitle: 'Safety & Auto-Switch',
    subtitle: 'Watches rolling limits at 85%, saves undo checkpoints, and presents clean jargon-free results.',
    alwaysActive: true,
    isLocalOnly: true,
    isParallel: false,
    supportsBestOfNRace: false,
    reservedCapacityPct: 0,
    defaultFallbackOrder: ['local'],
    allowsAccountOverride: false,
    agents: [
      {
        id: 'quota-rotation-supervisor',
        name: 'QuotaRotationSupervisor',
        friendlyLabel: 'Auto-Switch Guard',
        roleDescription: 'Monitors 5h, 8h, daily, and weekly windows and rotates cleanly at 85%.',
        requiredTier: 'local',
        fallbackTiers: [],
        maxConcurrentLanes: 1,
      },
      {
        id: 'undo-checkpoint-manager',
        name: 'UndoCheckpointManager',
        friendlyLabel: 'Undo Checkpoints',
        roleDescription: 'Saves recoverable snapshots so any build step can be undone cleanly.',
        requiredTier: 'local',
        fallbackTiers: [],
        maxConcurrentLanes: 1,
      },
      {
        id: 'clean-ux-presenter',
        name: 'CleanUXPresenter',
        friendlyLabel: 'Clean Presenter',
        roleDescription: 'Delivers clear progress indicators and plain-language summaries.',
        requiredTier: 'local',
        fallbackTiers: [],
        maxConcurrentLanes: 1,
      },
    ],
  },
] as const;

export const LAYER_MAP: Record<LayerId, SwarmLayerDefinition> = {
  0: SWARM_LAYERS[0],
  1: SWARM_LAYERS[1],
  2: SWARM_LAYERS[2],
  3: SWARM_LAYERS[3],
  4: SWARM_LAYERS[4],
  5: SWARM_LAYERS[5],
  6: SWARM_LAYERS[6],
};

export function getLayerById(id: LayerId): SwarmLayerDefinition {
  return LAYER_MAP[id];
}

export const COMPLEXITY_PROFILE_LABELS: Record<
  ExecutionComplexityProfile,
  { label: string; description: string }
> = {
  'quick-fix': {
    label: 'Quick Fix',
    description: 'Focused path (Layers 0 → 1 → 4 → 6) with 1 fast build lane.',
  },
  'feature-build': {
    label: 'Feature Build',
    description: 'Full 7-layer flow with 3–6 parallel build lanes and 2nd-AI checking.',
  },
  'full-project': {
    label: 'Full Project',
    description: 'All 7 layers with Best-of-N planning, up to 15 parallel lanes, and cross-audit.',
  },
};
