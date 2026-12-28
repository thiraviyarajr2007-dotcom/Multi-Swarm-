import { ConnectedAccount } from './quotaMath';
import { ProviderInvokeResult, invokeRealAccount } from './providerClient';

/**
 * "Best-of-N" Speculative Racing Engine ("Multi-AI Best Answer").
 * Concurrently dispatches critical subtasks to 2–3 distinct accounts/models,
 * scores real outputs deterministically (correctness, structure, edge-case coverage,
 * simplicity), and selects the strongest winner automatically.
 */

export interface RaceEntryScore {
  accountId: string;
  accountName: string;
  model: string;
  providerGroup: string;
  latencyMs: number;
  totalTokens: number;
  score: number;
  reasons: string[];
  outputText: string;
}

export interface SpeculativeRaceResult {
  winner: RaceEntryScore | null;
  runnersUp: RaceEntryScore[];
  failedCount: number;
  totalWallMs: number;
  summedLatencyMs: number;
}

/**
 * Deterministic lightweight Synthesis Judge rubric scoring real model responses.
 * Higher score wins: favors valid structured JSON/contracts, edge-case handling,
 * crisp code blocks, and clean simplicity without bloat.
 */
export function scoreCandidateOutput(outputText: string, latencyMs: number, expectJson = false): {
  score: number;
  reasons: string[];
} {
  const clean = outputText.trim();
  if (!clean) return { score: 0, reasons: ['Empty response'] };

  let score = 40;
  const reasons: string[] = [];

  if (expectJson) {
    const jsonCandidate = clean.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim() ?? clean;
    try {
      const parsed = JSON.parse(jsonCandidate) as { items?: unknown[]; tasks?: unknown[] };
      score += 25;
      reasons.push('Valid structured plan');
      if (Array.isArray(parsed.tasks) && parsed.tasks.length >= 2) {
        score += 12;
        reasons.push('Splits work into parallel tasks');
      }
      if (Array.isArray(parsed.items) && parsed.items.length >= 3) {
        score += 10;
        reasons.push('Includes smart upgrades');
      }
    } catch {
      score -= 10;
      reasons.push('Unstructured text');
    }
  } else {
    if (/```[\s\S]+```/.test(clean)) {
      score += 15;
      reasons.push('Includes clean code snippet');
    }
  }

  // Reward edge-case / safety / empty-state awareness
  if (/(error|empty|loading|fallback|retry|timeout|429)/i.test(clean)) {
    score += 10;
    reasons.push('Handles edge cases & errors');
  }
  if (/(test|verify|check|validat|accessib|mobile|responsive)/i.test(clean)) {
    score += 8;
    reasons.push('Covers polish & checks');
  }

  // Reward conciseness over bloated walls of text
  if (clean.length >= 120 && clean.length <= 4500) {
    score += 7;
    reasons.push('Clear & concise');
  } else if (clean.length > 8000) {
    score -= 6;
    reasons.push('Overly verbose');
  }

  // Mild latency tie-breaker (up to +5 for snappy responses)
  if (latencyMs > 0) {
    score += Math.max(0, Math.min(5, Math.round((5000 - latencyMs) / 1000)));
  }

  return { score: Math.max(0, Math.min(100, score)), reasons };
}

export async function runSpeculativeRace(params: {
  racers: ConnectedAccount[];
  prompt: string;
  systemInstruction?: string;
  jsonSchema?: Record<string, unknown>;
  invoker?: typeof invokeRealAccount;
  signal?: AbortSignal;
}): Promise<SpeculativeRaceResult> {
  const invoke = params.invoker ?? invokeRealAccount;
  const targets = params.racers.slice(0, 3);
  const t0 = performance.now();

  if (targets.length === 0) {
    return { winner: null, runnersUp: [], failedCount: 0, totalWallMs: 0, summedLatencyMs: 0 };
  }

  const settled = await Promise.allSettled(
    targets.map((account) =>
      invoke({
        account,
        prompt: params.prompt,
        systemInstruction: params.systemInstruction,
        jsonSchema: params.jsonSchema,
        signal: params.signal,
      })
    )
  );

  const totalWallMs = Math.round(performance.now() - t0);
  let failedCount = 0;
  let summedLatencyMs = 0;
  const scored: RaceEntryScore[] = [];

  for (let i = 0; i < settled.length; i++) {
    const item = settled[i];
    const acc = targets[i];
    if (item.status !== 'fulfilled') {
      failedCount += 1;
      continue;
    }
    const res: ProviderInvokeResult = item.value;
    summedLatencyMs += res.latencyMs;
    if (!res.ok || !res.outputText.trim()) {
      failedCount += 1;
      continue;
    }
    const { score, reasons } = scoreCandidateOutput(
      res.outputText,
      res.latencyMs,
      Boolean(params.jsonSchema)
    );
    scored.push({
      accountId: acc.id,
      accountName: res.accountName,
      model: res.model,
      providerGroup: acc.group,
      latencyMs: res.latencyMs,
      totalTokens: res.totalTokens,
      score,
      reasons,
      outputText: res.outputText,
    });
  }

  scored.sort((a, b) => b.score - a.score || a.latencyMs - b.latencyMs);

  return {
    winner: scored[0] ?? null,
    runnersUp: scored.slice(1),
    failedCount,
    totalWallMs,
    summedLatencyMs,
  };
}
