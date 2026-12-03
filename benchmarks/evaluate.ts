/**
 * Benchmark evaluator CLI.
 *
 * Runs the real ContextCourt engine over the labeled dataset and reports
 * ACTUAL precision/recall/F1 — never invented numbers.
 *
 * Usage: npm run bench            (table)
 *        npm run bench -- --json  (machine-readable)
 */
/* eslint-disable no-console -- CLI output is the purpose of this script */
import { readFileSync } from 'node:fs';
import { runBenchmark, type Confusion, type Dataset } from './harness';

const args = process.argv.slice(2);
const json = args.includes('--json');
const path = args.find((a) => !a.startsWith('--')) ?? new URL('./dataset.json', import.meta.url).pathname;
const dataset = JSON.parse(readFileSync(path, 'utf8')) as Dataset;
const report = runBenchmark(dataset);

if (json) {
  console.log(JSON.stringify({ ...report, evaluatedAt: new Date().toISOString() }, null, 2));
} else {
  const f = (x: number) => x.toFixed(3);
  const row = (name: string, c: Confusion) =>
    `| ${name.padEnd(8)} | ${String(c.n).padStart(3)} | ${String(c.tp).padStart(3)} | ${String(c.fp).padStart(3)} | ${String(c.fn).padStart(3)} | ${String(c.tn).padStart(3)} | ${f(c.precision)} | ${f(c.recall)} | ${f(c.f1)} | ${f(c.fpr)} |`;
  console.log('| Split    | n   | TP  | FP  | FN  | TN  | Prec  | Recall | F1    | FPR   |');
  console.log('|----------|-----|-----|-----|-----|-----|-------|--------|-------|-------|');
  for (const k of ['overall', 'dev', 'heldout', 'v1', 'v2'] as const) console.log(row(k, report[k]));
  const t = report.typeAccuracy;
  console.log(
    `\nDetection-type accuracy (verified TPs with expectType): ${t.correct}/${t.total} = ${f(t.rate)}`,
  );
  console.log('\n| Template | Label         | Correct | Engine statuses');
  console.log('|----------|---------------|---------|----------------');
  const ids = Object.keys(report.perTemplate).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  for (const id of ids) {
    const t = report.perTemplate[id]!;
    const statuses = Object.entries(t.statuses)
      .map(([s, n]) => `${s}×${n}`)
      .join(', ');
    console.log(
      `| ${id.padEnd(8)} | ${t.label.padEnd(13)} | ${`${t.correct}/${t.n}`.padEnd(7)} | ${statuses}`,
    );
  }
}
