/**
 * Runs the real benchmark harness (benchmarks/harness.ts → src/core) in the
 * browser over the committed dataset and unseen probe, so every number on
 * the landing page is computed on load, never typed in.
 */
import type { Confusion, Dataset } from '../../../benchmarks/harness';

export interface LiveBenchmark {
  overall: Confusion;
  probe: Confusion;
  ms: number;
}

let running: Promise<LiveBenchmark> | null = null;

export function runLiveBenchmark(): Promise<LiveBenchmark> {
  running ??= (async () => {
    const t0 = performance.now();
    const [{ runBenchmark }, dataset, probe] = await Promise.all([
      import('../../../benchmarks/harness'),
      import('../../../benchmarks/dataset.json'),
      import('../../../benchmarks/unseen-probe.json'),
    ]);
    const overall = runBenchmark(dataset.default as unknown as Dataset).overall;
    const unseen = runBenchmark(probe.default as unknown as Dataset).overall;
    return { overall, probe: unseen, ms: Math.round(performance.now() - t0) };
  })();
  running.catch(() => {
    running = null;
  });
  return running;
}
