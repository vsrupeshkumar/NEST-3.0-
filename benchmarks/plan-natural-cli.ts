/** Prints the natural-wording results; see plan-natural-bench.ts. */
import type { PlanVerdict } from '../src/core/planCheck';
import { scoreNatural } from './plan-natural-bench';

const rows = await scoreNatural();
const cells = (r: Record<PlanVerdict, number>) => `${r.STOP} | ${r.REVIEW} | ${r.CLEAR} | ${r.UNCHECKED}`;
console.log('| Set | Plans | STOP | REVIEW | CLEAR | UNCHECKED |\n| --- | --- | --- | --- | --- | --- |');
for (const r of rows) {
  console.log(`| ${r.name} | in conflict | ${cells(r.conflicts)} |`);
  console.log(`| ${r.name} | not in conflict | ${cells(r.others)} |`);
}
if (rows.some((r) => r.conflicts.CLEAR || r.others.STOP)) process.exitCode = 1;
