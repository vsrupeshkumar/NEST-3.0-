/**
 * npm run bench:handoff — Context Passport vs the pre-change export and two
 * approach-class baselines on the labeled scenarios. Writes nothing.
 */
import { readFileSync } from 'node:fs';
import { formatHandoffReport, runHandoffBench } from './passport-bench';
import type { Dataset } from './harness';

const load = (f: string) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8')) as Dataset;

for (const [name, file] of [
  ['Labeled scenarios', './dataset.json'],
  ['Unseen probe', './unseen-probe.json'],
] as const) {
  console.log(formatHandoffReport(name, await runHandoffBench(load(file))));
}
console.log(
  'Approach classes, not vendor products. Synthetic, author-generated threads; no human handoff time was measured.',
);
