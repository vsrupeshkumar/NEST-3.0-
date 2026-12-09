/**
 * Scale benchmark — how the analysis engine behaves on large evidence sets.
 *
 * Real Jira issues are not two-comment toy cases: long-running work collects
 * hundreds of comments, linked pages and restatements of the same decision.
 * This benchmark builds deterministic large workloads and times the REAL
 * normalizer + analyze() pipeline on them.
 *
 * Two workloads:
 *  - `thread`: one long issue thread where ten decisions are restated over
 *    and over and every 7th comment contradicts one of them (worst case for
 *    pairwise verification: almost every pair shares a predicate).
 *  - `mixed`: every labelled benchmark scenario (dev, held-out and the unseen
 *    probe) pooled into one evidence set, so supersession, exceptions,
 *    hedging, environments, conditions, stale and restricted evidence all
 *    meet each other across records.
 *
 * Shared by the CLI (`npm run bench:scale`) and the CI gate
 * (`tests/unit/scale-gate.test.ts`).
 */
import { readFileSync } from 'node:fs';
import { analyze, type AnalysisResult } from '../src/core/contradiction';
import { normalizeAll, resetPropositionIds } from '../src/core/normalizer';
import type { EvidenceRecord, Proposition, SourceSystem } from '../src/core/types';
import type { Scenario } from './harness';

export const SCALE_NOW = new Date('2026-12-01T00:00:00Z');

const THREAD_SUBJECTS = [
  'refunds over $500',
  'data exports',
  'prod deploys',
  'vendor contracts',
  'api keys',
  'customer logs',
  'pii fields',
  'release notes',
  'hotfixes',
  'feature flags',
];

function record(
  id: string,
  text: string,
  sourceSystem: SourceSystem,
  opts: { stale?: boolean; restricted?: boolean } = {},
): EvidenceRecord {
  return {
    id,
    tenantId: 'scale',
    sourceSystem,
    sourceObjectId: id,
    canonicalUrl: null,
    extractedText: text,
    sourceVersion: 'v1',
    observedAt: '2026-11-01T00:00:00Z',
    sourceUpdatedAt: '2026-11-01T00:00:00Z',
    contentDigest: `d-${id}`,
    accessContext: { userId: 'u1', retrievedVia: sourceSystem },
    extractionMethod: 'text_pattern',
    verification: opts.restricted ? 'access-restricted' : 'unverified',
    staleness: opts.stale ? 'stale' : 'current',
  };
}

/** One long issue thread: n comments restating ten decisions, every 7th one contradicting. */
export function threadWorkload(n: number): EvidenceRecord[] {
  return Array.from({ length: n }, (_, i) => {
    const subject = THREAD_SUBJECTS[i % THREAD_SUBJECTS.length]!;
    const text =
      i % 7 === 0
        ? `${subject} do not require security approval.`
        : `${subject} require security approval. Ok noted, will do.`;
    return record(`ev_T-1-c${i}`, text, 'jira');
  });
}

let scenarioCache: Scenario[] | null = null;
function allScenarios(): Scenario[] {
  if (!scenarioCache) {
    const load = (file: string) =>
      (JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')) as { scenarios: Scenario[] })
        .scenarios;
    scenarioCache = [...load('./dataset.json'), ...load('./unseen-probe.json')];
  }
  return scenarioCache;
}

/** Every labelled scenario pooled into one evidence set, cycled up to n records. */
export function mixedWorkload(n: number): EvidenceRecord[] {
  const texts: Array<{ text: string; system: SourceSystem; stale?: boolean; restricted?: boolean }> = [];
  for (const s of allScenarios()) {
    if (s.policy)
      texts.push({ text: s.policy, system: 'confluence', stale: s.stale, restricted: s.restricted });
    if (s.implementation)
      texts.push({ text: s.implementation, system: 'jira', stale: s.stale, restricted: s.restricted });
  }
  return Array.from({ length: n }, (_, i) => {
    const t = texts[i % texts.length]!;
    return record(`ev_M-${i}`, t.text, t.system, t);
  });
}

export interface ScaleRun {
  workload: 'thread' | 'mixed';
  records: number;
  propositions: number;
  normalizeMs: number;
  analyzeMs: number;
  findings: number;
  status: string;
}

export function analyzeWorkload(evidence: EvidenceRecord[]): {
  propositions: Proposition[];
  result: AnalysisResult;
} {
  resetPropositionIds();
  const propositions = normalizeAll(evidence);
  const result = analyze({
    tenantId: 'scale',
    evidence,
    propositions,
    affectedWork: [{ type: 'jira_issue', key: 'SCALE-1' }],
    now: SCALE_NOW,
  });
  return { propositions, result };
}

/** Median of `repeats` timed runs (after one warm-up) for one workload size. */
export function timeWorkload(workload: 'thread' | 'mixed', n: number, repeats = 3): ScaleRun {
  const evidence = workload === 'thread' ? threadWorkload(n) : mixedWorkload(n);
  analyzeWorkload(evidence); // warm-up: JIT and caches, not measured
  const normalize: number[] = [];
  const analysis: number[] = [];
  let last: { propositions: Proposition[]; result: AnalysisResult } | null = null;
  for (let r = 0; r < repeats; r++) {
    let t = performance.now();
    const propositions = normalizeAll(evidence);
    normalize.push(performance.now() - t);
    t = performance.now();
    const result = analyze({
      tenantId: 'scale',
      evidence,
      propositions,
      affectedWork: [{ type: 'jira_issue', key: 'SCALE-1' }],
      now: SCALE_NOW,
    });
    analysis.push(performance.now() - t);
    last = { propositions, result };
  }
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
  return {
    workload,
    records: n,
    propositions: last!.propositions.length,
    normalizeMs: median(normalize),
    analyzeMs: median(analysis),
    findings: last!.result.findings.length,
    status: last!.result.status,
  };
}

/**
 * In-memory KVS that counts round trips (each get / set / batch call is
 * one), records the largest value written, and supports Forge-style
 * batchSet / batchGet. Used to measure what persisting an analysis costs.
 */
function makeCountingKvs(opts: { batch?: boolean; maxBatch?: number }) {
  const data = new Map<string, unknown>();
  const stats = { roundTrips: 0, largestValueBytes: 0, largestBatch: 0 };
  const size = (v: unknown) => Buffer.byteLength(JSON.stringify(v) ?? '');
  const client = {
    data,
    stats,
    async set(key: string, value: unknown) {
      stats.roundTrips += 1;
      stats.largestValueBytes = Math.max(stats.largestValueBytes, size(value));
      data.set(key, value);
    },
    async get(key: string) {
      stats.roundTrips += 1;
      return data.get(key);
    },
    async delete(key: string) {
      stats.roundTrips += 1;
      data.delete(key);
    },
    query() {
      const all = Array.from(data.entries()).map(([key, value]) => ({ key, value }));
      const q = { where: () => q, cursor: () => q, limit: () => q, getMany: async () => ({ results: all }) };
      return q as never;
    },
  };
  if (!opts.batch) return client;
  const max = opts.maxBatch ?? 25;
  return Object.assign(client, {
    async batchSet(items: Array<{ key: string; value: unknown }>) {
      stats.roundTrips += 1;
      stats.largestBatch = Math.max(stats.largestBatch, items.length);
      if (items.length > max) throw new Error(`batch of ${items.length} exceeds ${max}`);
      for (const it of items) {
        stats.largestValueBytes = Math.max(stats.largestValueBytes, size(it.value));
        data.set(it.key, it.value);
      }
      return { successfulKeys: items.map((i) => ({ key: i.key })), failedKeys: [] };
    },
    async batchGet(items: Array<{ key: string }>) {
      stats.roundTrips += 1;
      stats.largestBatch = Math.max(stats.largestBatch, items.length);
      if (items.length > max) throw new Error(`batch of ${items.length} exceeds ${max}`);
      return {
        successfulKeys: items
          .filter((i) => data.has(i.key))
          .map((i) => ({ key: i.key, value: data.get(i.key) })),
        failedKeys: [],
      };
    },
  });
}

/** Counting KVS without batch support: one round trip per key. */
export function countingKvs() {
  return makeCountingKvs({});
}

/** Counting KVS with Forge-style batchSet / batchGet (at most 25 items per call). */
export function batchingKvs() {
  return makeCountingKvs({ batch: true }) as ReturnType<typeof countingKvs> & {
    batchSet(items: Array<{ key: string; value: unknown }>): Promise<{
      successfulKeys: Array<{ key: string }>;
      failedKeys: Array<{ key: string }>;
    }>;
    batchGet(items: Array<{ key: string }>): Promise<{
      successfulKeys: Array<{ key: string; value: unknown }>;
      failedKeys: Array<{ key: string }>;
    }>;
  };
}
