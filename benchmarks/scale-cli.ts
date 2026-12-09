/**
 * npm run bench:scale — analysis latency on large evidence sets (long issue
 * threads and the pooled labelled corpus). Writes nothing.
 */
import { timeWorkload } from './scale-bench';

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
console.log('\nMedian of timed runs after one warm-up, on this machine. See benchmarks/SCALE_RESULTS.md.');
