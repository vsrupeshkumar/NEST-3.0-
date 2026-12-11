/**
 * Plan check regression gate (benchmarks/plan-check-bench.ts).
 *
 * Invariants, not tuned numbers, on every split (dev, held-out, unseen probe):
 * a STOP is always a labeled contradiction, a labeled contradiction is never
 * cleared, and a plan with nothing to check against is never cleared. Recall
 * floors are the measured values; the baselines must clear more contradictions
 * than the plan check, which is the claim the README makes.
 */
import { readFileSync } from 'node:fs';
import { runPlanBench } from '../../benchmarks/plan-check-bench';
import type { Dataset } from '../../benchmarks/harness';

const load = (f: string) =>
  JSON.parse(readFileSync(new URL(`../../benchmarks/${f}`, import.meta.url), 'utf8')) as Dataset;

describe('plan check benchmark', async () => {
  const rows = await runPlanBench(load('dataset.json'), load('unseen-probe.json'));
  const [ours, ...baselines] = rows;
  const splits = ['dev', 'heldout', 'unseen'] as const;

  it.each(splits)('%s: every STOP is a real contradiction', (k) => {
    expect(ours!.splits[k].verdicts.STOP).toBeGreaterThan(0);
    expect(ours!.splits[k].stopPrecision).toBe(1);
  });

  it.each(splits)('%s: no contradiction and no unsupported plan is cleared', (k) => {
    expect(ours!.splits[k].contradictionsCleared).toBe(0);
    expect(ours!.splits[k].unsupportedCleared).toBe(0);
  });

  it('stops every provable contradiction on the labeled splits, and 10 of 12 unseen', () => {
    expect(ours!.splits.dev.stopRecall).toBe(1);
    expect(ours!.splits.heldout.stopRecall).toBe(1);
    expect(ours!.splits.unseen.stopRecall).toBeGreaterThanOrEqual(10 / 12);
  });

  it('a stale or restricted decision is never a STOP: it goes to a person', () => {
    // The 20 stale / restricted scenarios are labeled contradictions the record cannot prove.
    expect(ours!.splits.dev.verdicts.REVIEW + ours!.splits.heldout.verdicts.REVIEW).toBe(20);
  });

  it.each(splits)('%s: each approach-class baseline clears more contradictions', (k) => {
    expect(baselines).toHaveLength(2);
    for (const b of baselines) expect(b.splits[k].contradictionsCleared).toBeGreaterThan(0);
  });
});
