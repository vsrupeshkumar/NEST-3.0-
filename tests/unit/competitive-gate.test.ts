/**
 * Competitive gate: the head-to-head results in docs/COMPETITIVE_BENCHMARKS.md
 * are enforced on every `npm test`. Floors and orderings, not exact numbers:
 * an improvement passes, a regression (or a baseline overtaking us) fails.
 *
 * The experiment simulation runs at 300 seeds here (2000 in the CLI) to keep
 * the suite fast; the seeds are fixed, so the result is deterministic.
 */
import { contradictionHeadToHead, HELDOUT_CONTINUITY } from '../../benchmarks/head-to-head';
import {
  DEFAULT_EXPERIMENT_BENCH,
  runExperimentBench,
  type ExperimentBenchReport,
} from '../../benchmarks/experiments-bench';
import { DEFAULT_CONTINUITY_BENCH, runContinuityBench } from '../../benchmarks/continuity-bench';
import type { Dataset } from '../../benchmarks/harness';
import dataset from '../../benchmarks/dataset.json';
import probe from '../../benchmarks/unseen-probe.json';

describe('competitive gate: contradiction detection', () => {
  const rows = contradictionHeadToHead(dataset as unknown as Dataset, probe as unknown as Dataset);
  const engine = rows[0]!;
  const baselines = rows.slice(1);

  it('the engine never reports a false contradiction on any split', () => {
    for (const split of ['dev', 'heldout', 'unseen'] as const) expect(engine.splits[split].fp).toBe(0);
  });

  it('beats every approach-class baseline on F1 on held-out data and the unseen probe', () => {
    for (const b of baselines) {
      expect(engine.splits.heldout.f1).toBeGreaterThan(b.splits.heldout.f1);
      expect(engine.splits.unseen.f1).toBeGreaterThan(b.splits.unseen.f1);
    }
  });

  it('the baselines do raise false alarms (the gap is real, not an artefact)', () => {
    for (const b of baselines) expect(b.splits.heldout.fpr).toBeGreaterThan(0.1);
  });
});

describe('competitive gate: experiment readouts', () => {
  let report: ExperimentBenchReport;
  beforeAll(async () => {
    report = await runExperimentBench({ ...DEFAULT_EXPERIMENT_BENCH, sims: 300 });
  }, 60_000);

  it('keeps false winners at or below α under daily peeking', () => {
    expect(report.results.contextcourt.falseWinnerRate).toBeLessThanOrEqual(0.05);
    // …where a naive peeking dashboard does not.
    expect(report.results['naive-peeking'].falseWinnerRate).toBeGreaterThan(0.15);
  });

  it('refuses winners from a broken traffic split and from metric shopping', () => {
    const cc = report.results.contextcourt;
    expect(cc.srmFalseWinnerRate).toBeLessThanOrEqual(0.08);
    expect(cc.metricShoppingFalseWinnerRate).toBeLessThanOrEqual(0.05);
    for (const p of ['naive-peeking', 'fixed-horizon'] as const) {
      expect(report.results[p].srmFalseWinnerRate).toBeGreaterThan(cc.srmFalseWinnerRate * 4);
      expect(report.results[p].metricShoppingFalseWinnerRate).toBeGreaterThan(0.15);
    }
  });

  it('reaches the planned power when given the sample its planner asks for', () => {
    expect(report.results.contextcourt.powerAtOwnPlan!.power).toBeGreaterThanOrEqual(0.78);
  });
});

describe('competitive gate: knowledge continuity', () => {
  for (const [label, cfg, floor] of [
    ['design orgs', DEFAULT_CONTINUITY_BENCH, 0.88],
    ['held-out orgs', HELDOUT_CONTINUITY, 0.8],
  ] as const) {
    it(`finds single-holder subjects better than activity-based methods (${label})`, () => {
      const r = runContinuityBench(cfg).results;
      expect(r.contextcourt.atRisk.f1).toBeGreaterThanOrEqual(floor);
      expect(r.contextcourt.atRisk.f1).toBeGreaterThan(r['activity-share'].atRisk.f1 + 0.3);
      expect(r.contextcourt.atRisk.f1).toBeGreaterThan(r['distinct-contributors'].atRisk.f1 + 0.3);
      expect(r.contextcourt.truckFactorMAE).toBeLessThan(r['activity-share'].truckFactorMAE);
    });
  }
});
