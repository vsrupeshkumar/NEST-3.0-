/**
 * npm run bench:plan — the plan check against the labeled scenarios and the
 * unseen probe, beside two approach-class baselines. Writes nothing.
 */
import { readFileSync } from 'node:fs';
import { formatPlanReport, runPlanBench } from './plan-check-bench';
import type { Dataset } from './harness';

const load = (f: string) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8')) as Dataset;

console.log(formatPlanReport(await runPlanBench(load('./dataset.json'), load('./unseen-probe.json'))));
console.log(
  '\nApproach classes, not vendor products: a baseline that does not flag a plan has no "not checked", so it reads as cleared.',
);
