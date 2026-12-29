import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildCombinedOutputBundle,
  computeLineDiff,
  findMatchingAttachedFile,
  mergeBuildOutputs,
  sanitizeAttachedFiles,
  shouldSkipDirectoryName,
  shouldSkipProjectFile,
} from './outputMerger.ts';
import type { WaveLaneTelemetry } from './waveOrchestrator.ts';

function makeLane(overrides: Partial<WaveLaneTelemetry> & { id: string; title: string }): WaveLaneTelemetry {
  return {
    wave: 2,
    roleLabel: 'Parallel Builder',
    accountName: 'Groq Fast',
    model: 'llama-3.3-70b-versatile',
    providerGroup: 'groq',
    status: 'done',
    latencyMs: 120,
    totalTokens: 240,
    tokensPerSec: 120,
    outputText: '',
    ...overrides,
  };
}

test('mergeBuildOutputs parses fenced files, deduplicates paths, and applies Quick Fixer overrides', () => {
  const lanes: WaveLaneTelemetry[] = [
    makeLane({
      id: 'w2-a',
      title: 'Header UI',
      outputText: [
        'Updated header component:',
        '```tsx:src/components/Header.tsx',
        'export function Header() { return <header>Old</header>; }',
        '```',
        '### src/utils/format.ts',
        '```ts',
        'export const fmt = (n: number) => `${n}`;',
        '```',
      ].join('\n'),
    }),
    makeLane({
      id: 'w3-fix',
      wave: 3,
      roleLabel: 'Quick Fixer',
      title: 'Fix Header',
      accountName: 'Claude Checker',
      model: 'claude-sonnet-4',
      outputText: [
        '```tsx:./src/components/Header.tsx',
        'export function Header() { return <header>Fixed</header>; }',
        '```',
      ].join('\n'),
    }),
    makeLane({
      id: 'w2-err',
      title: 'Failed Lane',
      status: 'error',
      outputText: 'partial error text',
      errorMessage: 'HTTP 429',
    }),
  ];

  const merged = mergeBuildOutputs(lanes);
  assert.equal(merged.length, 2);

  const header = merged.find((f) => f.path === 'src/components/Header.tsx');
  assert.ok(header);
  assert.equal(header.isPatchedByFixer, true);
  assert.ok(header.content.includes('Fixed'));

  const fmt = merged.find((f) => f.path === 'src/utils/format.ts');
  assert.ok(fmt);
  assert.equal(fmt.isPatchedByFixer, false);
});

test('mergeBuildOutputs wraps prose-only completed lanes cleanly as summary notes', () => {
  const merged = mergeBuildOutputs([
    makeLane({
      id: 'w2-prose',
      title: 'Implementation Plan Summary',
      outputText: 'Everything compiles cleanly and handles empty states gracefully.',
    }),
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].isSummary, true);
  assert.match(merged[0].path, /\.md$/);
});

test('buildCombinedOutputBundle produces clean copyable Markdown with plan and files', () => {
  const bundle = buildCombinedOutputBundle(
    'Add dark header',
    {
      lockedAt: 1,
      architectAccountName: 'Claude',
      architectModel: 'opus',
      summary: 'Clean header update',
      sharedTypes: 'export interface HeaderProps { title: string; }',
      coreGoals: ['Keep matte black'],
      smartUpgrades: [],
      tasks: [],
    },
    [
      {
        id: 'f1',
        path: 'src/Header.tsx',
        language: 'tsx',
        content: 'export const Header = () => null;',
        sourceLaneTitle: 'Header',
        accountName: 'Groq',
        model: 'llama',
        isSummary: false,
        isPatchedByFixer: false,
      },
    ]
  );

  assert.ok(bundle.includes('Add dark header'));
  assert.ok(bundle.includes('Clean header update'));
  assert.ok(bundle.includes('HeaderProps'));
  assert.ok(bundle.includes('## src/Header.tsx'));
  assert.ok(bundle.includes('export const Header = () => null;'));
});

test('computeLineDiff detects added, removed, and unchanged lines accurately', () => {
  const oldSrc = ['const a = 1;', 'const b = 2;', 'export { a, b };'].join('\n');
  const newSrc = ['const a = 1;', 'const b = 20;', 'const c = 3;', 'export { a, b, c };'].join('\n');

  const diff = computeLineDiff(oldSrc, newSrc);
  assert.equal(diff.truncated, false);
  assert.equal(diff.addedCount, 3);
  assert.equal(diff.removedCount, 2);
  assert.ok(diff.lines.some((l) => l.type === 'same' && l.text === 'const a = 1;'));
  assert.ok(diff.lines.some((l) => l.type === 'add' && l.text === 'const c = 3;'));
  assert.ok(diff.lines.some((l) => l.type === 'remove' && l.text === 'const b = 2;'));
});

test('sanitizeAttachedFiles skips binaries/node_modules, redacts secrets, and builds real symbol map', () => {
  assert.equal(shouldSkipDirectoryName('node_modules'), true);
  assert.equal(shouldSkipDirectoryName('.git'), true);
  assert.equal(shouldSkipDirectoryName('dist'), true);
  assert.equal(shouldSkipDirectoryName('src'), false);
  assert.equal(shouldSkipProjectFile('node_modules/react/index.js', 100), true);
  assert.equal(shouldSkipProjectFile('assets/logo.png', 2000), true);
  assert.equal(shouldSkipProjectFile('src/App.tsx', 1200), false);

  const res = sanitizeAttachedFiles(
    [
      {
        path: './src/config.ts',
        content: 'export const API_KEY = "sk-live-secret000000000000";\nexport function loadCfg() { return API_KEY; }',
      },
      {
        path: 'node_modules/pkg/index.js',
        content: 'export const ignored = true;',
      },
      {
        path: 'public/banner.png',
        content: 'binarydata',
      },
    ],
    true
  );

  assert.equal(res.files.length, 1);
  assert.equal(res.skippedCount, 2);
  assert.ok(res.totalSecretsHidden >= 1);
  assert.equal(res.files[0].content.includes('sk-live-secret000000000000'), false);
  assert.ok(res.symbolMap.compressedSummary.includes('src/config.ts'));
  assert.ok(res.symbolMap.compressedSummary.includes('loadCfg'));

  const match = findMatchingAttachedFile('config.ts', res.files);
  assert.equal(match?.path, 'src/config.ts');
});
