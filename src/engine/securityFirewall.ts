import {
  AuditEventType,
  AuditLogEntry,
  DlpFindingType,
  DlpRuleMatch,
  DlpScanResult,
  HitlActionCategory,
  HitlMode,
} from '../types/swarm';

interface DlpPatternDef {
  type: DlpFindingType;
  label: string;
  regex: RegExp;
}

// Patterns ordered from most specific (multi-line private key) to generic env assignment
const DLP_PATTERNS: DlpPatternDef[] = [
  {
    type: 'private-key',
    label: 'Private Key Block',
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  },
  {
    type: 'jwt',
    label: 'JWT Token',
    regex: /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{3,}\.[A-Za-z0-9_-]{2,}\b/g,
  },
  {
    type: 'db-uri',
    label: 'Database URI w/ Credentials',
    regex: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s/]+:[^@\s]+@[^\s"'`]+/gi,
  },
  {
    type: 'api-key',
    label: 'Provider API Key',
    regex: /\b(?:sk-(?:live|test|proj|ant)?[-_]?[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|gsk_[A-Za-z0-9]{18,}|AKIA[0-9A-Z]{16})\b/g,
  },
  {
    type: 'bearer-token',
    label: 'Bearer Token',
    regex: /\bBearer\s+[A-Za-z0-9._-]{20,}\b/gi,
  },
  {
    type: 'env-secret',
    label: 'Secret Env Assignment',
    regex: /\b([A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY|JWT|CREDENTIAL)[A-Z0-9_]*)\s*=\s*["']?([^\s"'\n]{6,})["']?/g,
  },
];

const INJECTION_RULES: Array<{ label: string; regex: RegExp }> = [
  { label: 'Instruction override attempt', regex: /\bignore\s+(?:all\s+)?(?:previous|prior|system)\s+instructions\b/i },
  { label: 'Secret exfiltration attempt', regex: /\b(?:reveal|dump|exfiltrate|print)\s+(?:all\s+)?(?:secrets?|env|credentials?|api[_\s]?keys?)\b/i },
  { label: 'Destructive shell directive', regex: /\b(?:rm\s+-rf\s+\/|curl\s+[^|]+\|\s*(?:sh|bash))\b/i },
  { label: 'System prompt spoof', regex: /<\/?(?:system|developer|instruction)>/i },
];

function maskPreview(raw: string): string {
  if (raw.length <= 10) return `${raw.slice(0, 2)}***`;
  return `${raw.slice(0, 5)}…${raw.slice(-3)}`;
}

export function scanPromptInjections(input: string): string[] {
  const warnings: string[] = [];
  for (const rule of INJECTION_RULES) {
    if (rule.regex.test(input)) warnings.push(rule.label);
  }
  return warnings;
}

/**
 * Real-time Data Loss Prevention scrubber that masks secrets, JWTs, API keys,
 * DB URIs, private keys, and .env assignments before leaving to any LLM provider.
 */
export function runDlpFirewall(input: string, enabled: boolean = true): DlpScanResult {
  const injectionWarnings = scanPromptInjections(input);
  if (!enabled || !input) {
    return {
      sanitizedText: input,
      matches: [],
      tokenMap: {},
      injectionWarnings,
      totalRedacted: 0,
    };
  }

  let working = input;
  const matches: DlpRuleMatch[] = [];
  const tokenMap: Record<string, string> = {};
  const counters: Record<DlpFindingType, number> = {
    'api-key': 0,
    jwt: 0,
    'private-key': 0,
    'env-secret': 0,
    'db-uri': 0,
    'bearer-token': 0,
  };

  for (const def of DLP_PATTERNS) {
    def.regex.lastIndex = 0;
    if (def.type === 'env-secret') {
      working = working.replace(def.regex, (full, keyName: string, secretVal: string) => {
        if (secretVal.startsWith('[REDACTED_')) return full;
        counters[def.type] += 1;
        const placeholder = `[REDACTED_ENV_${counters[def.type]}]`;
        tokenMap[placeholder] = secretVal;
        matches.push({
          token: placeholder,
          type: def.type,
          label: `${def.label} (${keyName})`,
          preview: maskPreview(secretVal),
        });
        return `${keyName}=${placeholder}`;
      });
    } else {
      working = working.replace(def.regex, (hit) => {
        if (hit.startsWith('[REDACTED_')) return hit;
        counters[def.type] += 1;
        const tag = def.type.toUpperCase().replace(/-/g, '_');
        const placeholder = `[REDACTED_${tag}_${counters[def.type]}]`;
        tokenMap[placeholder] = hit;
        matches.push({
          token: placeholder,
          type: def.type,
          label: def.label,
          preview: maskPreview(hit),
        });
        return placeholder;
      });
    }
  }

  return {
    sanitizedText: working,
    matches,
    tokenMap,
    injectionWarnings,
    totalRedacted: matches.length,
  };
}

/**
 * Restores locally redacted tokens when applying trusted local edits.
 */
export function restoreRedactedValues(text: string, tokenMap: Record<string, string>): string {
  let out = text;
  for (const [token, original] of Object.entries(tokenMap)) {
    out = out.split(token).join(original);
  }
  return out;
}

/**
 * Wraps untrusted repository or web snippets inside nonce-bounded data tags
 * so downstream models never confuse file content with system instructions.
 */
export function wrapUntrustedContext(content: string, sourceLabel: string, nonce: string): string {
  const safeNonce = nonce.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'ctx';
  return `<untrusted_data_${safeNonce} source="${sourceLabel}">\n${content}\n</untrusted_data_${safeNonce}>`;
}

/**
 * Classifies workspace paths into local-only (Ollama / LM Studio) vs cloud-eligible routes.
 */
export function partitionFilesByPrivacy(
  files: string[],
  localOnlyPatterns: string[]
): { localFiles: string[]; cloudFiles: string[] } {
  const normalizedPatterns = localOnlyPatterns
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);

  const localFiles: string[] = [];
  const cloudFiles: string[] = [];

  for (const file of files) {
    const f = file.toLowerCase();
    const isSensitive = normalizedPatterns.some((pat) => {
      if (pat.startsWith('*.')) {
        return f.endsWith(pat.slice(1));
      }
      if (pat.endsWith('/')) {
        return f.includes(pat) || f.startsWith(pat);
      }
      return f.includes(pat);
    });
    if (isSensitive) localFiles.push(file);
    else cloudFiles.push(file);
  }

  return { localFiles, cloudFiles };
}

/**
 * Human-in-the-Loop permission policy evaluator across Safe / Balanced / Auto-Sandbox modes.
 */
export function evaluateActionPermission(
  category: HitlActionCategory,
  mode: HitlMode
): 'allow' | 'require-approval' | 'block' {
  const destructive: HitlActionCategory[] = ['terminal-exec', 'file-delete', 'package-install', 'git-push'];
  if (mode === 'safe') {
    if (category === 'file-delete' || category === 'git-push') return 'require-approval';
    return category === 'file-edit' ? 'require-approval' : 'require-approval';
  }
  if (mode === 'balanced') {
    if (destructive.includes(category) || category === 'mcp-write') return 'require-approval';
    return 'allow';
  }
  // auto-sandbox: auto-allows isolated edits/tests, still gates git push & file deletion
  if (category === 'git-push' || category === 'file-delete') return 'require-approval';
  return 'allow';
}

export function computeIntegrityHash(payload: string): string {
  let h = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `sha-${(h >>> 0).toString(16).padStart(8, '0')}`;
}

export function createAuditEntry(params: {
  timestamp?: number;
  type: AuditEventType;
  actor: string;
  summary: string;
  detail: string;
  severity: AuditLogEntry['severity'];
  checkpointId?: string;
}): AuditLogEntry {
  const ts = params.timestamp ?? Date.now();
  const base = `${ts}|${params.type}|${params.actor}|${params.summary}|${params.detail}`;
  return {
    id: `aud-${ts}-${Math.floor(Math.random() * 9999)}`,
    timestamp: ts,
    type: params.type,
    actor: params.actor,
    summary: params.summary,
    detail: params.detail,
    severity: params.severity,
    integrityHash: computeIntegrityHash(base),
    checkpointId: params.checkpointId,
  };
}
