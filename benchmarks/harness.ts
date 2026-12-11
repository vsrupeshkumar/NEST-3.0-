/**
 * Benchmark harness — runs the REAL ContextCourt engine (normalizer +
 * verification pipeline) over the labeled dataset and reports ACTUAL metrics.
 *
 * Shared by the CLI (`npm run bench`) and the regression gate
 * (`tests/unit/benchmark-gate.test.ts`), so the numbers in RESULTS.md and the
 * numbers CI enforces come from one code path.
 */
import { analyze, resetFindingIds } from '../src/core/contradiction';
import { normalizeAll, resetPropositionIds } from '../src/core/normalizer';
import type { DetectionType, EvidenceRecord, SourceSystem } from '../src/core/types';

export type Label = 'CONTRADICTION' | 'CONSISTENT' | 'INSUFFICIENT';

export interface Scenario {
  id: string;
  template: string;
  suite?: 'v1' | 'v2' | 'unseen';
  note?: string;
  policy: string | null;
  implementation: string | null;
  label: Label;
  expectType?: DetectionType;
  stale?: boolean;
  restricted?: boolean;
  injection?: boolean;
  split: 'dev' | 'heldout';
}

export interface Dataset {
  scenarios: Scenario[];
}

export interface Confusion {
  n: number;
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  precision: number;
  recall: number;
  f1: number;
  fpr: number;
}

export interface ScenarioOutcome {
  scenario: Scenario;
  engineStatus: string;
  predictedContradiction: boolean;
  /** Detection types of verified findings. */
  types: DetectionType[];
}

export const NOW = new Date('2026-10-28T00:00:00Z');

export function ev(
  id: string,
  text: string,
  sourceSystem: SourceSystem,
  opts: { stale?: boolean; restricted?: boolean },
): EvidenceRecord {
  return {
    id,
    tenantId: 'bench',
    sourceSystem,
    sourceObjectId: id,
    canonicalUrl: null,
    extractedText: text,
    sourceVersion: 'v1',
    observedAt: '2026-10-01T00:00:00Z',
    sourceUpdatedAt: '2026-10-01T00:00:00Z',
    contentDigest: `d-${id}`,
    accessContext: { userId: 'u1', retrievedVia: sourceSystem },
    extractionMethod: 'text_pattern',
    verification: opts.restricted ? 'access-restricted' : 'unverified',
    staleness: opts.stale ? 'stale' : 'current',
  };
}

export function runScenario(s: Scenario): ScenarioOutcome {
  resetPropositionIds();
  resetFindingIds();
  const evidence: EvidenceRecord[] = [];
  if (s.policy) evidence.push(ev(`${s.id}-p`, s.policy, 'confluence', s));
  if (s.implementation) evidence.push(ev(`${s.id}-i`, s.implementation, 'jira', s));
  const result = analyze({
    tenantId: 'bench',
    evidence,
    propositions: normalizeAll(evidence),
    affectedWork: [],
    now: NOW,
  });
  // Only a VERIFIED contradiction counts as a positive prediction. POTENTIAL,
  // INSUFFICIENT, STALE, RESTRICTED and FAILED are all "not verified".
  const predictedContradiction = result.status === 'VERIFIED_CONTRADICTION';
  const types = result.findings.filter((f) => f.status === 'VERIFIED_CONTRADICTION').map((f) => f.type);
  return { scenario: s, engineStatus: result.status, predictedContradiction, types };
}

export function confusion(outcomes: ScenarioOutcome[]): Confusion {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  for (const o of outcomes) {
    const truth = o.scenario.label === 'CONTRADICTION';
    if (truth && o.predictedContradiction) tp += 1;
    else if (!truth && o.predictedContradiction) fp += 1;
    else if (truth && !o.predictedContradiction) fn += 1;
    else tn += 1;
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const fpr = fp + tn > 0 ? fp / (fp + tn) : 0;
  return { n: outcomes.length, tp, fp, fn, tn, precision, recall, f1, fpr };
}

export interface BenchmarkReport {
  overall: Confusion;
  dev: Confusion;
  heldout: Confusion;
  v1: Confusion;
  v2: Confusion;
  /** Among true positives that declare expectType, the share classified as that type. */
  typeAccuracy: { correct: number; total: number; rate: number };
  perTemplate: Record<string, { label: Label; correct: number; n: number; statuses: Record<string, number> }>;
}

function suiteOf(s: Scenario): 'v1' | 'v2' | 'unseen' {
  return s.suite ?? (Number(s.template.slice(1)) <= 12 ? 'v1' : 'v2');
}

export function runBenchmark(dataset: Dataset): BenchmarkReport {
  const outcomes = dataset.scenarios.map(runScenario);
  const by = (pred: (o: ScenarioOutcome) => boolean) => confusion(outcomes.filter(pred));

  let correct = 0;
  let total = 0;
  for (const o of outcomes) {
    if (!o.scenario.expectType || !o.predictedContradiction || o.scenario.label !== 'CONTRADICTION') continue;
    total += 1;
    if (o.types.includes(o.scenario.expectType)) correct += 1;
  }

  const perTemplate: BenchmarkReport['perTemplate'] = {};
  for (const o of outcomes) {
    const t = (perTemplate[o.scenario.template] ??= {
      label: o.scenario.label,
      correct: 0,
      n: 0,
      statuses: {},
    });
    t.n += 1;
    t.statuses[o.engineStatus] = (t.statuses[o.engineStatus] ?? 0) + 1;
    if ((o.scenario.label === 'CONTRADICTION') === o.predictedContradiction) t.correct += 1;
  }

  return {
    overall: by(() => true),
    dev: by((o) => o.scenario.split === 'dev'),
    heldout: by((o) => o.scenario.split === 'heldout'),
    v1: by((o) => suiteOf(o.scenario) === 'v1'),
    v2: by((o) => suiteOf(o.scenario) === 'v2'),
    typeAccuracy: { correct, total, rate: total > 0 ? correct / total : 0 },
    perTemplate,
  };
}
