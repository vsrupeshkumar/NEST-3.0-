/**
 * Token-efficiency benchmark CLI (see context-efficiency.ts).
 *
 * Usage: npm run bench:context            (table)
 *        npm run bench:context -- --json  (machine-readable)
 *        npm run bench:context -- benchmarks/unseen-probe.json
 */
/* eslint-disable no-console -- CLI output is the purpose of this script */
import { readFileSync } from 'node:fs';
import type { Dataset } from './harness';
import { runEfficiency } from './context-efficiency';

const args = process.argv.slice(2);
const path = args.find((a) => !a.startsWith('--')) ?? new URL('./dataset.json', import.meta.url).pathname;
const report = runEfficiency(JSON.parse(readFileSync(path, 'utf8')) as Dataset);
if (args.includes('--json')) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const p = report.pack;
  console.log(`Scenarios:                 ${report.scenarios}`);
  console.log(`Tokens in scope:           ${report.tokensInScope}`);
  console.log(`Tokens sent (context pack): ${report.tokensSent}`);
  console.log(`Reduction:                 ${(report.reduction * 100).toFixed(1)}%`);
  console.log(`Verdict preserved:         ${report.verdictPreserved}/${report.scenarios}`);
  console.log(`Chatter changed verdict:   ${report.noiseChangedVerdict}/${report.scenarios}`);
  console.log(
    `On the pack:               P ${p.precision.toFixed(3)} · R ${p.recall.toFixed(3)} · FPR ${p.fpr.toFixed(3)} (TP ${p.tp} FP ${p.fp} FN ${p.fn} TN ${p.tn})`,
  );
}
