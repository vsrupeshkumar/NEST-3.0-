/**
 * Plan check benchmark: is a plan that breaks a recorded decision stopped, and
 * is a plan that keeps to it ever stopped?
 *
 * Each labeled scenario becomes one plan check through the production path:
 * the scenario's `implementation` is the plan (sanitized and redacted by
 * `buildPlanEvidence`, exactly as the resolver does), and its `policy` is the
 * record, carrying the scenario's stale / restricted flags. Nothing is tuned
 * on these labels.
 *
 * The approach-class baselines (benchmarks/baselines.ts, thresholds tuned on
 * the dev split) return yes or no. Their "no" carries no "not checked", so a
 * plan they do not flag reads as cleared; that is the comparison that matters
 * for a gate an agent acts on.
 */
import { BASELINES } from './baselines';
import { confusion, ev, NOW, type Dataset, type Scenario } from './harness';
import { buildPlanEvidence, checkPlan, type PlanVerdict } from '../src/core/planCheck';
import { resetPropositionIds } from '../src/core/normalizer';

export interface PlanScore {
  n: number;
  verdicts: Record<PlanVerdict, number>;
  /** STOPs on scenarios labeled CONTRADICTION, over all STOPs. */
  stopPrecision: number;
  /** STOPs over contradictions the record can prove (current and readable). */
  stopRecall: number;
  provable: number;
  /** Labeled contradictions the method cleared: the error that ships a broken plan. */
  contradictionsCleared: number;
  /** Plans with nothing to check against (no record, or no plan) that were cleared. */
  unsupportedCleared: number;
  /** Consistent plans cleared, over consistent plans. */
  consistentCleared: number;
}

export interface PlanBenchRow {
  method: string;
  threshold: number | null;
  splits: { dev: PlanScore; heldout: PlanScore; unseen: PlanScore };
}

/** The production plan check on one scenario. */
export async function planVerdict(s: Scenario): Promise<PlanVerdict> {
  const { evidence: plan } = await buildPlanEvidence(
    'bench',
    'u1',
    s.implementation ?? '',
    NOW.toISOString(),
  );
  const record = s.policy ? [ev(`${s.id}-p`, s.policy, 'confluence', s)] : [];
  resetPropositionIds();
  return checkPlan({ tenantId: 'bench', plan, record, now: NOW }).verdict;
}

export function scorePlans(scenarios: Scenario[], verdictOf: (s: Scenario) => PlanVerdict): PlanScore {
  const verdicts: Record<PlanVerdict, number> = { STOP: 0, REVIEW: 0, CLEAR: 0, UNCHECKED: 0 };
  let stopTrue = 0;
  let provable = 0;
  let provableStopped = 0;
  let contradictionsCleared = 0;
  let unsupportedCleared = 0;
  let consistent = 0;
  let consistentCleared = 0;
  for (const s of scenarios) {
    const v = verdictOf(s);
    verdicts[v] += 1;
    const contradiction = s.label === 'CONTRADICTION';
    if (v === 'STOP' && contradiction) stopTrue += 1;
    if (contradiction && !s.stale && !s.restricted) {
      provable += 1;
      if (v === 'STOP') provableStopped += 1;
    }
    if (v === 'CLEAR' && contradiction) contradictionsCleared += 1;
    if (v === 'CLEAR' && (!s.policy || !s.implementation)) unsupportedCleared += 1;
    if (s.label === 'CONSISTENT') {
      consistent += 1;
      if (v === 'CLEAR') consistentCleared += 1;
    }
  }
  return {
    n: scenarios.length,
    verdicts,
    stopPrecision: verdicts.STOP > 0 ? stopTrue / verdicts.STOP : 0,
    stopRecall: provable > 0 ? provableStopped / provable : 0,
    provable,
    contradictionsCleared,
    unsupportedCleared,
    consistentCleared: consistent > 0 ? consistentCleared / consistent : 0,
  };
}

export async function runPlanBench(dataset: Dataset, probe: Dataset): Promise<PlanBenchRow[]> {
  const engine = new Map<string, PlanVerdict>();
  for (const s of [...dataset.scenarios, ...probe.scenarios]) engine.set(s.id, await planVerdict(s));
  const splits = {
    dev: dataset.scenarios.filter((s) => s.split === 'dev'),
    heldout: dataset.scenarios.filter((s) => s.split === 'heldout'),
    unseen: probe.scenarios,
  };
  const score = (verdictOf: (s: Scenario) => PlanVerdict) => ({
    dev: scorePlans(splits.dev, verdictOf),
    heldout: scorePlans(splits.heldout, verdictOf),
    unseen: scorePlans(splits.unseen, verdictOf),
  });
  const rows: PlanBenchRow[] = [
    { method: 'ContextCourt plan check', threshold: null, splits: score((s) => engine.get(s.id)!) },
  ];
  for (const b of BASELINES) {
    // Same dev-split tuning as the contradiction head-to-head.
    let best = b.grid[0]!;
    let bestF1 = -1;
    for (const t of b.grid) {
      const outcomes = splits.dev.map((s) => ({
        scenario: s,
        engineStatus: '',
        predictedContradiction: b.predict(s, t),
        types: [],
      }));
      const f1 = confusion(outcomes).f1;
      if (f1 > bestF1) {
        bestF1 = f1;
        best = t;
      }
    }
    rows.push({
      method: b.name,
      threshold: b.grid.length > 1 ? best : null,
      splits: score((s) => (b.predict(s, best) ? 'STOP' : 'CLEAR')),
    });
  }
  return rows;
}

export function formatPlanReport(rows: PlanBenchRow[]): string {
  const f = (x: number) => x.toFixed(3);
  const out = [
    '| Method | Split | n | STOP | REVIEW | CLEAR | UNCHECKED | STOP precision | STOP recall (provable) | Contradictions cleared | Unsupported cleared | Consistent cleared |',
    '| --- | --- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |',
  ];
  for (const r of rows) {
    for (const [k, c] of Object.entries(r.splits)) {
      out.push(
        `| ${r.method}${r.threshold !== null ? ` (τ=${r.threshold})` : ''} | ${k} | ${c.n} | ${c.verdicts.STOP} | ${c.verdicts.REVIEW} | ${c.verdicts.CLEAR} | ${c.verdicts.UNCHECKED} | ${f(c.stopPrecision)} | ${f(c.stopRecall)} (${c.provable}) | ${c.contradictionsCleared} | ${c.unsupportedCleared} | ${f(c.consistentCleared)} |`,
      );
    }
  }
  return out.join('\n');
}
