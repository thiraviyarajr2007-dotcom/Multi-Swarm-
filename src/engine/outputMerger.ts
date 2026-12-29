import { runDlpFirewall } from './securityFirewall.ts';
import {
  ProjectSymbolMap,
  buildCompressedSymbolMap,
  extractSymbolsFromSource,
} from './swarmBlackboard.ts';
import type { WaveLaneTelemetry } from './waveOrchestrator.ts';
import type { LockedInterfaceContract } from './swarmBlackboard.ts';

/**
 * Pure utilities for merging parallel Layer 4/5 outputs into deduplicated,
 * copyable/downloadable files, computing readable line diffs against attached
 * Layer 0 source files, and sanitizing local project files before any AI call.
 */

export interface AttachedProjectFile {
  path: string;
  content: string;
  sizeBytes: number;
  secretsHidden: number;
}

export interface MergedOutputFile {
  id: string;
  path: string;
  language: string;
  content: string;
  sourceLaneTitle: string;
  accountName: string;
  model: string;
  isSummary: boolean;
  isPatchedByFixer: boolean;
}

export interface DiffLine {
  type: 'same' | 'add' | 'remove';
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface FileDiffSummary {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  truncated: boolean;
}

export interface SanitizedBatchResult {
  files: AttachedProjectFile[];
  symbolMap: ProjectSymbolMap;
  totalSecretsHidden: number;
  skippedCount: number;
  contextSnippet: string;
}

const SKIPPED_PATH_SEGMENTS = [
  'node_modules/',
  '.git/',
  'dist/',
  'build/',
  '.next/',
  '.playwright-cli/',
  'coverage/',
];

const BINARY_EXT_RE =
  /\.(png|jpe?g|gif|webp|ico|svg|pdf|zip|tar|gz|woff2?|ttf|eot|mp[34]|webm|mov|wav|exe|dll|so|dylib|wasm|lockb|bin)$/i;

const SKIPPED_FILE_RE = /(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|\.DS_Store)$/i;

export const MAX_ATTACHED_FILES = 60;
export const MAX_FILE_BYTES = 120_000;
export const MAX_TOTAL_BYTES = 600_000;

export function normalizeLogicalPath(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/');
}

export const SKIPPED_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.playwright-cli',
  'coverage',
  '.turbo',
  '.cache',
  '__pycache__',
]);

export function shouldSkipDirectoryName(dirName: string): boolean {
  return SKIPPED_DIR_NAMES.has(dirName.trim().toLowerCase());
}

export function shouldSkipProjectFile(relPath: string, sizeBytes: number): boolean {
  const norm = normalizeLogicalPath(relPath).toLowerCase();
  if (!norm) return true;
  if (sizeBytes <= 0 || sizeBytes > MAX_FILE_BYTES) return true;
  if (SKIPPED_PATH_SEGMENTS.some((seg) => norm.includes(seg))) return true;
  if (BINARY_EXT_RE.test(norm)) return true;
  if (SKIPPED_FILE_RE.test(norm)) return true;
  return false;
}

/**
 * Runs Privacy Shield redaction and FastRepoMapper symbol extraction over attached local files.
 * Zero secrets leave raw in memory once sanitized.
 */
export function sanitizeAttachedFiles(
  rawFiles: Array<{ path: string; content: string }>,
  privacyShield: boolean
): SanitizedBatchResult {
  const kept: AttachedProjectFile[] = [];
  let totalBytes = 0;
  let totalSecretsHidden = 0;
  let skippedCount = 0;

  for (const raw of rawFiles) {
    const cleanPath = normalizeLogicalPath(raw.path);
    const sizeBytes = new TextEncoder().encode(raw.content).length;
    if (
      kept.length >= MAX_ATTACHED_FILES ||
      shouldSkipProjectFile(cleanPath, sizeBytes) ||
      totalBytes + sizeBytes > MAX_TOTAL_BYTES
    ) {
      skippedCount += 1;
      continue;
    }

    const scrubbed = runDlpFirewall(raw.content, privacyShield);
    totalSecretsHidden += scrubbed.totalRedacted;
    totalBytes += sizeBytes;
    kept.push({
      path: cleanPath,
      content: scrubbed.sanitizedText,
      sizeBytes,
      secretsHidden: scrubbed.totalRedacted,
    });
  }

  const entries = kept.map((f) => extractSymbolsFromSource(f.path, f.content));
  const symbolMap = buildCompressedSymbolMap(entries);

  // Build compact sanitized snippet digest for Layer 4 workers (capped cleanly)
  const digestParts: string[] = [];
  let digestChars = 0;
  for (const f of kept) {
    if (digestChars >= 8000) break;
    const excerpt = f.content.slice(0, 1200);
    digestParts.push(`--- ${f.path} ---\n${excerpt}`);
    digestChars += excerpt.length;
  }

  return {
    files: kept,
    symbolMap,
    totalSecretsHidden,
    skippedCount,
    contextSnippet: digestParts.join('\n\n'),
  };
}

const FILE_EXT_FROM_LANG: Record<string, string> = {
  ts: 'ts',
  typescript: 'ts',
  tsx: 'tsx',
  js: 'js',
  javascript: 'js',
  jsx: 'jsx',
  json: 'json',
  css: 'css',
  html: 'html',
  md: 'md',
  markdown: 'md',
  py: 'py',
  python: 'py',
  sh: 'sh',
  bash: 'sh',
  sql: 'sql',
  yml: 'yml',
  yaml: 'yml',
};

function guessPathFromTitle(title: string, lang: string, index: number): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  const ext = FILE_EXT_FROM_LANG[lang.toLowerCase()] ?? 'txt';
  return `${slug || `output-${index + 1}`}.${ext}`;
}

function extractFilenameHint(contextBefore: string, infoString: string): { path: string | null; lang: string } {
  // Check fence info string: e.g. ```tsx:src/App.tsx or ```ts file=src/util.ts or ```src/App.tsx
  const info = infoString.trim();
  let lang = 'text';
  const colonMatch = info.match(/^([A-Za-z0-9_+-]+):([^\s]+)$/);
  if (colonMatch) {
    return { lang: colonMatch[1].toLowerCase(), path: normalizeLogicalPath(colonMatch[2]) };
  }
  const attrMatch = info.match(/^([A-Za-z0-9_+-]+)\s+(?:file|path|title)=["']?([^\s"']+)["']?/i);
  if (attrMatch) {
    return { lang: attrMatch[1].toLowerCase(), path: normalizeLogicalPath(attrMatch[2]) };
  }
  if (/^[A-Za-z0-9_+-]+$/.test(info)) {
    lang = info.toLowerCase();
  } else if (info.includes('/') || /\.[A-Za-z0-9]{1,5}$/.test(info)) {
    return { lang: info.split('.').pop()?.toLowerCase() ?? 'text', path: normalizeLogicalPath(info) };
  }

  // Look at last 2 non-empty lines before the fence for heading / File: path
  const tailLines = contextBefore
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-2);

  for (let i = tailLines.length - 1; i >= 0; i--) {
    const line = tailLines[i];
    const hintMatch = line.match(
      /^(?:#{1,4}\s*|\*\*\s*|File:\s*|`)+([A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,8})(?:\s*`|\s*\*\*|\s*:)?$/i
    );
    if (hintMatch && !hintMatch[1].startsWith('http')) {
      return { lang, path: normalizeLogicalPath(hintMatch[1]) };
    }
    const labelMatch = line.match(/^(?:File|Path|Updated|Created):\s*`?([A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,8})`?/i);
    if (labelMatch) {
      return { lang, path: normalizeLogicalPath(labelMatch[1]) };
    }
  }

  return { lang, path: null };
}

function extractInlineCommentPath(code: string): string | null {
  const firstLine = code.split('\n', 1)[0]?.trim() ?? '';
  const m = firstLine.match(/^(?:\/\/|#|\/\*|<!--)\s*(?:file:\s*)?([A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,8})(?:\s*\*\/|\s*-->)?$/i);
  if (m && !m[1].startsWith('http') && m[1].includes('.')) {
    return normalizeLogicalPath(m[1]);
  }
  return null;
}

/**
 * Parses completed parallel lanes into deduplicated, copyable/downloadable files.
 * Layer 5 Quick Fixer outputs override matching paths from earlier Layer 4 lanes.
 */
export function mergeBuildOutputs(lanes: WaveLaneTelemetry[]): MergedOutputFile[] {
  const eligible = lanes.filter((l) => (l.status === 'done' || l.status === 'switched') && l.outputText.trim().length > 0);
  if (eligible.length === 0) return [];

  // Prioritize Layer 4 build lanes (wave 2) then Layer 5 quick fixers (wave 3, excluding raw JSON audit lane)
  const buildLanes = eligible.filter(
    (l) => l.wave === 2 || (l.wave === 3 && l.roleLabel === 'Quick Fixer')
  );
  const sourceLanes = buildLanes.length > 0 ? buildLanes : eligible;

  const byPath = new Map<string, MergedOutputFile>();
  const fenceRe = /```([^\n`]*)\n([\s\S]*?)```/g;

  for (const lane of sourceLanes) {
    const isFixer = lane.wave === 3 && lane.roleLabel === 'Quick Fixer';
    const text = lane.outputText;
    let foundFence = false;
    let lastEnd = 0;
    let matchIdx = 0;
    let m: RegExpExecArray | null;
    fenceRe.lastIndex = 0;

    while ((m = fenceRe.exec(text)) !== null) {
      foundFence = true;
      const before = text.slice(lastEnd, m.index);
      lastEnd = m.index + m[0].length;
      const info = m[1] ?? '';
      const code = (m[2] ?? '').replace(/\s+$/, '');
      if (!code.trim()) continue;

      const hinted = extractFilenameHint(before, info);
      const inlinePath = !hinted.path ? extractInlineCommentPath(code) : null;
      const resolvedPath =
        hinted.path ??
        inlinePath ??
        guessPathFromTitle(lane.title, hinted.lang, matchIdx);
      const key = resolvedPath.toLowerCase();

      byPath.set(key, {
        id: `file-${key.replace(/[^a-z0-9_-]/g, '-')}`,
        path: resolvedPath,
        language: hinted.lang || resolvedPath.split('.').pop()?.toLowerCase() || 'text',
        content: code,
        sourceLaneTitle: lane.title,
        accountName: lane.accountName,
        model: lane.model,
        isSummary: false,
        isPatchedByFixer: isFixer,
      });
      matchIdx += 1;
    }

    if (!foundFence) {
      // Check if it looks like plain JSON audit/contract output; format cleanly as summary
      const summaryPath = normalizeLogicalPath(
        `${lane.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || lane.id}.md`
      );
      const key = summaryPath.toLowerCase();
      byPath.set(key, {
        id: `sum-${key.replace(/[^a-z0-9_-]/g, '-')}`,
        path: summaryPath,
        language: 'markdown',
        content: text.trim(),
        sourceLaneTitle: lane.title,
        accountName: lane.accountName,
        model: lane.model,
        isSummary: true,
        isPatchedByFixer: isFixer,
      });
    }
  }

  return Array.from(byPath.values());
}

/**
 * Generates a single clean Markdown bundle containing the shared plan and all merged files
 * for 1-click Copy All or Download All (.md).
 */
export function buildCombinedOutputBundle(
  prompt: string,
  contract: LockedInterfaceContract | null,
  files: MergedOutputFile[]
): string {
  const parts: string[] = [`# QuantaPool Build Result`, `**Request:** ${prompt.trim()}`];
  if (contract?.summary) {
    parts.push(`**Plan:** ${contract.summary}`);
  }
  if (contract?.sharedTypes?.trim()) {
    parts.push(`## Shared Definitions\n\`\`\`ts\n${contract.sharedTypes.trim()}\n\`\`\``);
  }
  for (const file of files) {
    if (file.isSummary) {
      parts.push(`## ${file.sourceLaneTitle}\n${file.content}`);
    } else {
      parts.push(`## ${file.path}\n\`\`\`${file.language}\n${file.content}\n\`\`\``);
    }
  }
  return parts.join('\n\n');
}

/**
 * Clean LCS line diff for comparing a merged output file against an attached Layer 0 file.
 * Caps matrix size safely so huge files never freeze the browser tab.
 */
export function computeLineDiff(original: string, updated: string, maxLines = 260): FileDiffSummary {
  const aRaw = original.replace(/\r\n/g, '\n').split('\n');
  const bRaw = updated.replace(/\r\n/g, '\n').split('\n');
  const truncated = aRaw.length > maxLines || bRaw.length > maxLines;
  const a = aRaw.slice(0, maxLines);
  const b = bRaw.slice(0, maxLines);

  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let addedCount = 0;
  let removedCount = 0;

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      lines.push({ type: 'same', text: a[i], oldLine: i + 1, newLine: j + 1 });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ type: 'remove', text: a[i], oldLine: i + 1 });
      removedCount += 1;
      i += 1;
    } else {
      lines.push({ type: 'add', text: b[j], newLine: j + 1 });
      addedCount += 1;
      j += 1;
    }
  }
  while (i < m) {
    lines.push({ type: 'remove', text: a[i], oldLine: i + 1 });
    removedCount += 1;
    i += 1;
  }
  while (j < n) {
    lines.push({ type: 'add', text: b[j], newLine: j + 1 });
    addedCount += 1;
    j += 1;
  }

  return { lines, addedCount, removedCount, truncated };
}

/**
 * Matches a merged output file path to an attached Layer 0 file (case-insensitive / suffix safe).
 */
export function findMatchingAttachedFile(
  outputPath: string,
  attached: AttachedProjectFile[]
): AttachedProjectFile | null {
  const target = normalizeLogicalPath(outputPath).toLowerCase();
  if (!target || attached.length === 0) return null;
  const exact = attached.find((f) => normalizeLogicalPath(f.path).toLowerCase() === target);
  if (exact) return exact;
  return (
    attached.find((f) => {
      const p = normalizeLogicalPath(f.path).toLowerCase();
      return p.endsWith('/' + target) || target.endsWith('/' + p);
    }) ?? null
  );
}
