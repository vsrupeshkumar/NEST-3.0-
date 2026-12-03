/**
 * Benchmark regression gate.
 *
 * Runs the full labeled benchmark (benchmarks/dataset.json) through the real
 * engine on every `npm test`, so a change that reintroduces a false verified
 * contradiction — the failure mode that matters most for a product whose
 * invariant is "no evidence → no verified contradiction" — fails CI.
 *
 * Floors, not exact numbers: improvements pass; regressions fail.
 */
import { runBenchmark, type Dataset } from '../../benchmarks/harness';
import dataset from '../../benchmarks/dataset.json';

const report = runBenchmark(dataset as unknown as Dataset);

describe('benchmark gate', () => {
  it('covers both suites', () => {
    expect(report.v1.n).toBe(120);
    expect(report.v2.n).toBeGreaterThanOrEqual(140);
  });

  it('never reports a false VERIFIED contradiction (precision = 1, FPR = 0)', () => {
    expect(report.overall.fp).toBe(0);
  });

  it('keeps recall at or above the measured floor', () => {
    // The only accepted misses are T9 (stale) and T10 (restricted): the engine
    // must refuse to verify those by design.
    expect(report.overall.recall).toBeGreaterThanOrEqual(0.86);
    expect(report.perTemplate.T9!.statuses.STALE_EVIDENCE).toBe(10);
    expect(report.perTemplate.T10!.statuses.ACCESS_RESTRICTED).toBe(10);
  });

  it('classifies verified findings with the expected detection type', () => {
    expect(report.typeAccuracy.total).toBeGreaterThan(0);
    expect(report.typeAccuracy.rate).toBe(1);
  });
});
