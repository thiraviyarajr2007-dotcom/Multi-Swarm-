/**
 * Shared in-RAM Swarm Blackboard storing the compressed Project Symbol Map,
 * locked Strict Interface Contract, parallel lane artifacts, audit findings,
 * and Undo checkpoints so concurrent builders never collide or re-read the repo.
 */

export interface SymbolMapEntry {
  path: string;
  exports: string[];
  types: string[];
  dependencies: string[];
}

export interface ProjectSymbolMap {
  generatedAt: number;
  files: SymbolMapEntry[];
  compressedSummary: string;
}

export interface InterfaceContractTask {
  id: string;
  title: string;
  ownedFiles: string[];
  complexity: 'fast' | 'complex' | 'polish';
  description: string;
}

export interface LockedInterfaceContract {
  lockedAt: number;
  architectAccountName: string;
  architectModel: string;
  summary: string;
  sharedTypes: string;
  coreGoals: string[];
  smartUpgrades: string[];
  tasks: InterfaceContractTask[];
}

export interface LaneArtifact {
  taskId: string;
  title: string;
  ownedFiles: string[];
  providerGroup: string;
  accountId: string;
  accountName: string;
  model: string;
  outputText: string;
  latencyMs: number;
  totalTokens: number;
  tokensPerSec: number;
  switchedFrom?: string;
  timestamp: number;
}

export interface AuditFinding {
  id: string;
  severity: 'critical' | 'warning' | 'note';
  summary: string;
  targetFile?: string;
  suggestedFix?: string;
}

export interface BlackboardCheckpoint {
  id: string;
  label: string;
  timestamp: number;
  artifactsCount: number;
}

export interface SwarmBlackboardState {
  sessionId: string;
  userPrompt: string;
  symbolMap: ProjectSymbolMap | null;
  skillContext: string;
  contract: LockedInterfaceContract | null;
  artifacts: Record<string, LaneArtifact>;
  findings: AuditFinding[];
  checkpoints: BlackboardCheckpoint[];
}

/**
 * Compresses arbitrary project file metadata into a token-lean symbol map string
 * stored hot in RAM for Wave 0 -> Wave 2 workers.
 */
export function buildCompressedSymbolMap(entries: SymbolMapEntry[]): ProjectSymbolMap {
  const safeEntries = entries.slice(0, 120);
  const lines = safeEntries.map((e) => {
    const exp = e.exports.length > 0 ? `exports:[${e.exports.slice(0, 8).join(',')}]` : '';
    const typ = e.types.length > 0 ? `types:[${e.types.slice(0, 8).join(',')}]` : '';
    const dep = e.dependencies.length > 0 ? `deps:[${e.dependencies.slice(0, 6).join(',')}]` : '';
    return `${e.path} ${[exp, typ, dep].filter(Boolean).join(' ')}`.trim();
  });
  return {
    generatedAt: Date.now(),
    files: safeEntries,
    compressedSummary: lines.join('\n'),
  };
}

/**
 * Builds a clean regex-based symbol summary from in-memory source text (0 external deps).
 */
export function extractSymbolsFromSource(filePath: string, source: string): SymbolMapEntry {
  const exportsSet = new Set<string>();
  const typesSet = new Set<string>();
  const depsSet = new Set<string>();

  for (const m of source.matchAll(/export\s+(?:async\s+)?(?:function|const|class|let)\s+([A-Za-z0-9_]+)/g)) {
    exportsSet.add(m[1]);
  }
  for (const m of source.matchAll(/export\s+(?:interface|type|enum)\s+([A-Za-z0-9_]+)/g)) {
    typesSet.add(m[1]);
  }
  for (const m of source.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
    depsSet.add(m[1]);
  }

  return {
    path: filePath,
    exports: Array.from(exportsSet),
    types: Array.from(typesSet),
    dependencies: Array.from(depsSet),
  };
}

export class SwarmBlackboard {
  private state: SwarmBlackboardState;

  constructor(sessionId: string, userPrompt: string, skillContext = '') {
    this.state = {
      sessionId,
      userPrompt,
      symbolMap: null,
      skillContext,
      contract: null,
      artifacts: {},
      findings: [],
      checkpoints: [],
    };
  }

  snapshot(): SwarmBlackboardState {
    return {
      ...this.state,
      artifacts: { ...this.state.artifacts },
      findings: [...this.state.findings],
      checkpoints: [...this.state.checkpoints],
    };
  }

  setSymbolMap(map: ProjectSymbolMap): void {
    this.state.symbolMap = map;
  }

  setSkillContext(ctx: string): void {
    this.state.skillContext = ctx;
  }

  lockContract(contract: LockedInterfaceContract): void {
    this.state.contract = contract;
    this.recordCheckpoint('Contract locked');
  }

  putArtifact(artifact: LaneArtifact): void {
    this.state.artifacts[artifact.taskId] = artifact;
  }

  setFindings(findings: AuditFinding[]): void {
    this.state.findings = findings;
  }

  recordCheckpoint(label: string): BlackboardCheckpoint {
    const cp: BlackboardCheckpoint = {
      id: `cp-${Date.now().toString(36)}-${this.state.checkpoints.length}`,
      label,
      timestamp: Date.now(),
      artifactsCount: Object.keys(this.state.artifacts).length,
    };
    this.state.checkpoints.push(cp);
    return cp;
  }

  /**
   * Produces a compact, conflict-free context bundle handed to every parallel worker
   * and reused identically on mid-stream failover retries.
   */
  buildWorkerContext(task?: InterfaceContractTask): string {
    const parts: string[] = [`Goal: ${this.state.userPrompt}`];
    if (this.state.skillContext.trim()) {
      parts.push(`Guides:\n${this.state.skillContext.trim()}`);
    }
    if (this.state.symbolMap?.compressedSummary) {
      parts.push(`Project Map:\n${this.state.symbolMap.compressedSummary}`);
    }
    if (this.state.contract) {
      parts.push(`Shared Contract Summary: ${this.state.contract.summary}`);
      if (this.state.contract.sharedTypes.trim()) {
        parts.push(`Shared Types:\n${this.state.contract.sharedTypes}`);
      }
    }
    if (task) {
      parts.push(
        `Assigned Task: ${task.title}\nOwned Files: ${task.ownedFiles.join(', ') || 'module scope'}\nInstructions: ${task.description}`
      );
    }
    return parts.join('\n\n');
  }

  buildAuditBundle(): string {
    const artifactSummaries = Object.values(this.state.artifacts)
      .map((a) => `### ${a.title} (${a.accountName} / ${a.model})\n${a.outputText.slice(0, 2200)}`)
      .join('\n\n');
    return `${this.buildWorkerContext()}\n\nGenerated Outputs to Audit:\n${artifactSummaries}`;
  }
}
