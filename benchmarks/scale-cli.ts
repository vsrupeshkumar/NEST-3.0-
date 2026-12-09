/**
 * npm run bench:scale — analysis latency on large evidence sets (long issue
 * threads and the pooled labelled corpus). Writes nothing.
 */
import { CASE_FINDING_CAP, persistAnalysisResult } from '../src/resolvers/index';
import { analyzeWorkload, batchingKvs, mixedWorkload, threadWorkload, timeWorkload } from './scale-bench';

const SIZES: Array<['thread' | 'mixed', number]> = [
  ['thread', 100],
  ['thread', 400],
  ['thread', 800],
  ['thread', 2000],
  ['mixed', 284],
  ['mixed', 568],
  ['mixed', 1136],
];

console.log('workload  records  propositions  findings  normalize ms  analyze ms');
for (const [workload, n] of SIZES) {
  const r = timeWorkload(workload, n, n >= 2000 ? 3 : 5);
  console.log(
    [
      r.workload.padEnd(8),
      String(r.records).padStart(7),
      String(r.propositions).padStart(13),
      String(r.findings).padStart(9),
      r.normalizeMs.toFixed(1).padStart(13),
      r.analyzeMs.toFixed(1).padStart(11),
    ].join(' '),
  );
}
console.log('\nStoring the result (Forge KVS calls; one batch call writes up to 20 keys)');
console.log('workload  records  findings  stored  case record KiB  KVS calls  one-per-finding calls');
for (const [workload, n] of [
  ['thread', 800],
  ['thread', 2000],
  ['mixed', 1136],
] as const) {
  const { result } = analyzeWorkload(workload === 'thread' ? threadWorkload(n) : mixedWorkload(n));
  const kvs = batchingKvs();
  const stored = await persistAnalysisResult('scale', 'u1', 'SCALE-1', result, kvs as never);
  console.log(
    [
      workload.padEnd(8),
      String(n).padStart(7),
      String(result.findings.length).padStart(9),
      String(stored?.storedFindings ?? 0).padStart(7),
      (kvs.stats.largestValueBytes / 1024).toFixed(1).padStart(16),
      String(kvs.stats.roundTrips).padStart(10),
      String(result.findings.length + 2).padStart(22),
    ].join(' '),
  );
}
console.log(`A case keeps the ${CASE_FINDING_CAP} most important findings and counts the rest.`);

console.log('\nMedian of timed runs after one warm-up, on this machine. See benchmarks/SCALE_RESULTS.md.');
