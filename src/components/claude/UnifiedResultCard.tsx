import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  FileText,
  GitCompare,
  Sparkles,
} from 'lucide-react';
import { LockedInterfaceContract } from '../../engine/swarmBlackboard';
import {
  AttachedProjectFile,
  MergedOutputFile,
  buildCombinedOutputBundle,
  computeLineDiff,
  findMatchingAttachedFile,
} from '../../engine/outputMerger';

interface UnifiedResultCardProps {
  prompt: string;
  contract: LockedInterfaceContract | null;
  files: MergedOutputFile[];
  attachedFiles: AttachedProjectFile[];
}

function triggerDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.split('/').pop() || 'result.txt';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function UnifiedResultCard({
  prompt,
  contract,
  files,
  attachedFiles,
}: UnifiedResultCardProps) {
  const [selectedId, setSelectedId] = useState<string>(files[0]?.id ?? '');
  const [viewMode, setViewMode] = useState<'code' | 'diff'>('code');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const selectedFile = useMemo(
    () => files.find((f) => f.id === selectedId) ?? files[0] ?? null,
    [files, selectedId]
  );

  const matchedBase = useMemo(
    () => (selectedFile && !selectedFile.isSummary ? findMatchingAttachedFile(selectedFile.path, attachedFiles) : null),
    [selectedFile, attachedFiles]
  );

  const activeDiff = useMemo(() => {
    if (!selectedFile || !matchedBase) return null;
    return computeLineDiff(matchedBase.content, selectedFile.content);
  }, [selectedFile, matchedBase]);

  const fileDiffStats = useMemo(() => {
    const map = new Map<string, { added: number; removed: number }>();
    for (const f of files) {
      if (f.isSummary) continue;
      const base = findMatchingAttachedFile(f.path, attachedFiles);
      if (base) {
        const diff = computeLineDiff(base.content, f.content);
        map.set(f.id, { added: diff.addedCount, removed: diff.removedCount });
      }
    }
    return map;
  }, [files, attachedFiles]);

  const effectiveMode = matchedBase ? viewMode : 'code';

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts; ignore silently
    }
  };

  if (files.length === 0) return null;

  const combinedBundle = buildCombinedOutputBundle(prompt, contract, files);
  const codeCount = files.filter((f) => !f.isSummary).length;

  return (
    <section
      data-testid="unified-result-card"
      className="rounded-2xl border border-[#262626] bg-[#141414] overflow-hidden"
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262626] px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[#10B981] shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[#F5F5F5]">Unified Build Result</h2>
            <span className="text-[11px] text-[#A1A1AA] tabular-nums">
              {codeCount > 0
                ? `${codeCount} file${codeCount === 1 ? '' : 's'}${files.length > codeCount ? ` · ${files.length - codeCount} note${files.length - codeCount === 1 ? '' : 's'}` : ''}`
                : `${files.length} summary${files.length === 1 ? '' : 'ies'}`}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-[#71717A]">
            Merged from parallel lanes with duplicates removed and latest Quick Fixes applied.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="copy-all-output-btn"
            onClick={() => void copyText('all', combinedBundle)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#262626] bg-[#0A0A0A] px-3 py-1.5 text-[11px] font-medium text-[#F5F5F5] hover:border-[#3A3A3A] transition-colors cursor-pointer"
          >
            {copiedKey === 'all' ? <Check className="h-3.5 w-3.5 text-[#10B981]" /> : <Copy className="h-3.5 w-3.5 text-[#A1A1AA]" />}
            {copiedKey === 'all' ? 'Copied All' : 'Copy All'}
          </button>

          <button
            type="button"
            data-testid="download-all-output-btn"
            onClick={() => triggerDownload('quantapool-build-result.md', combinedBundle)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#F5F5F5] px-3 py-1.5 text-[11px] font-semibold text-[#0A0A0A] hover:bg-white transition-colors cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Download Bundle
          </button>
        </div>
      </div>

      {/* Body: File list + Active file preview */}
      <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] min-w-0">
        {/* File List */}
        <div className="border-b border-[#262626] lg:border-b-0 lg:border-r bg-[#0F0F0F] p-2.5 flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-x-visible lg:max-h-[420px] lg:overflow-y-auto">
          {files.map((file) => {
            const active = selectedFile?.id === file.id;
            const stats = fileDiffStats.get(file.id);
            return (
              <button
                key={file.id}
                type="button"
                data-testid={`merged-file-tab-${file.id}`}
                onClick={() => {
                  setSelectedId(file.id);
                  const hasMatch = !file.isSummary && Boolean(findMatchingAttachedFile(file.path, attachedFiles));
                  setViewMode(hasMatch ? 'diff' : 'code');
                }}
                className={`shrink-0 lg:w-full rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer space-y-0.5 ${
                  active
                    ? 'border-[#D97757]/50 bg-[#D97757]/10 text-[#F5F5F5]'
                    : 'border-transparent hover:border-[#262626] hover:bg-[#141414] text-[#A1A1AA]'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  {file.isSummary ? (
                    <FileText className="h-3.5 w-3.5 shrink-0 text-[#71717A]" aria-hidden="true" />
                  ) : (
                    <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#D97757]" aria-hidden="true" />
                  )}
                  <span className="truncate text-[11px] font-medium text-[#F5F5F5]">
                    {file.path.split('/').pop()}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[10px] text-[#71717A]">
                  <span className="truncate">
                    {file.isPatchedByFixer ? 'Quick Fix' : file.path.includes('/') ? file.path.split('/').slice(0, -1).join('/') : file.accountName}
                  </span>
                  {stats && (
                    <span className="shrink-0 tabular-nums">
                      <span className="text-[#10B981]">+{stats.added}</span>
                      {' / '}
                      <span className="text-amber-400">-{stats.removed}</span>
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Active File Viewer */}
        {selectedFile && (
          <div className="min-w-0 flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#262626] bg-[#111111] px-4 py-2.5">
              <div className="min-w-0">
                <p className="truncate font-mono text-xs font-medium text-[#F5F5F5]">{selectedFile.path}</p>
                <p className="text-[10px] text-[#71717A] truncate">
                  Built by {selectedFile.accountName} ({selectedFile.model})
                  {selectedFile.isPatchedByFixer ? ' · Updated by Quick Fixer' : ''}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {matchedBase && (
                  <div
                    role="group"
                    aria-label="Preview format"
                    className="inline-flex rounded-lg border border-[#262626] bg-[#0A0A0A] p-0.5 mr-1"
                  >
                    <button
                      type="button"
                      data-testid="result-view-code"
                      onClick={() => setViewMode('code')}
                      className={`rounded-md px-2 py-1 text-[10px] font-medium cursor-pointer transition-colors ${
                        effectiveMode === 'code' ? 'bg-[#262626] text-[#F5F5F5]' : 'text-[#A1A1AA] hover:text-[#F5F5F5]'
                      }`}
                    >
                      Code
                    </button>
                    <button
                      type="button"
                      data-testid="result-view-diff"
                      onClick={() => setViewMode('diff')}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-medium cursor-pointer transition-colors ${
                        effectiveMode === 'diff' ? 'bg-[#D97757] text-[#0A0A0A]' : 'text-[#A1A1AA] hover:text-[#F5F5F5]'
                      }`}
                    >
                      <GitCompare className="h-3 w-3" />
                      Diff
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  data-testid="copy-current-file-btn"
                  onClick={() => void copyText(selectedFile.id, selectedFile.content)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#262626] bg-[#0A0A0A] px-2.5 py-1 text-[10px] font-medium text-[#D4D4D8] hover:text-[#F5F5F5] cursor-pointer"
                >
                  {copiedKey === selectedFile.id ? <Check className="h-3 w-3 text-[#10B981]" /> : <Copy className="h-3 w-3" />}
                  {copiedKey === selectedFile.id ? 'Copied' : 'Copy'}
                </button>

                <button
                  type="button"
                  data-testid="download-current-file-btn"
                  onClick={() => triggerDownload(selectedFile.path, selectedFile.content)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#262626] bg-[#0A0A0A] px-2.5 py-1 text-[10px] font-medium text-[#D4D4D8] hover:text-[#F5F5F5] cursor-pointer"
                >
                  <Download className="h-3 w-3" />
                  Save
                </button>
              </div>
            </div>

            <div className="max-h-[420px] overflow-auto bg-[#0A0A0A] p-4">
              {effectiveMode === 'diff' && activeDiff ? (
                <div className="font-mono text-[11px] leading-relaxed" data-testid="file-diff-view">
                  <div className="mb-2 flex items-center gap-3 text-[10px] text-[#71717A] font-sans">
                    <span className="text-[#10B981]">+{activeDiff.addedCount} added</span>
                    <span className="text-amber-400">-{activeDiff.removedCount} removed</span>
                    {activeDiff.truncated && <span>Showing first 260 lines</span>}
                  </div>
                  {activeDiff.lines.map((line, idx) => (
                    <div
                      key={idx}
                      className={`grid grid-cols-[2.5rem_1rem_1fr] gap-1 px-2 rounded-sm whitespace-pre-wrap break-words ${
                        line.type === 'add'
                          ? 'bg-[#10B981]/12 text-[#A7F3D0]'
                          : line.type === 'remove'
                            ? 'bg-amber-500/12 text-amber-200'
                            : 'text-[#A1A1AA]'
                      }`}
                    >
                      <span className="select-none text-right text-[#52525B] tabular-nums pr-1">
                        {line.newLine ?? line.oldLine ?? ''}
                      </span>
                      <span className="select-none font-bold">
                        {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                      </span>
                      <span>{line.text || ' '}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-[#E4E4E7]">
                  {selectedFile.content}
                </pre>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
