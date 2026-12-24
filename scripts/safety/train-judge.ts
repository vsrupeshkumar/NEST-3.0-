/**
 * Teach the judge which findings turn out to be real: logistic regression on what the specialists filed and the
 * challenger let stand, over the labelled sets the swarm was built on. The held-out sets are refused.
 *
 *   npx vite-node scripts/safety/train-judge.ts benchmarks/safety/blind/t*.json
 */
import { writeFileSync } from 'node:fs';
import { specialists } from '../../src/safety/agents';
import { challenge, featuresOf, judge, type JudgeModel } from '../../src/safety/swarm';
import { f1, hits, load, score, type Labelled } from './score';

const paths = process.argv.slice(2);
if (paths.some((p) => p.includes('heldout'))) throw new Error('the judge does not learn from a held-out set');
const rows = load(paths);
const told = rows.map((r) => {
  const { standing } = challenge(specialists(r.case).flatMap((s) => s.found));
  return standing.map((f) => ({
    f,
    x: featuresOf(f, standing),
    y: r.issues.some((i) => hits(f, i)) ? 1 : 0,
    standing,
  }));
});
type Example = (typeof told)[number][number];

function learn(examples: Example[]): Record<string, number> {
  const names = [...new Set(examples.flatMap((e) => Object.keys(e.x)))];
  const w: Record<string, number> = Object.fromEntries(names.map((k) => [k, 0]));
  for (let step = 0; step < 3000; step++) {
    const g: Record<string, number> = Object.fromEntries(names.map((k) => [k, k === 'bias' ? 0 : w[k]!]));
    for (const e of examples) {
      let z = 0;
      for (const [k, v] of Object.entries(e.x)) z += v * w[k]!;
      const d = 1 / (1 + Math.exp(-z)) - e.y;
      for (const [k, v] of Object.entries(e.x)) g[k]! += d * v;
    }
    for (const k of names) w[k]! -= (4 / examples.length) * g[k]!;
  }
  return w;
}

/** Every set in turn is judged by a judge that never saw it. The cuts are chosen on those rulings. */
const setOf = (r: Labelled): string => r.case.id.split('-')[0]!;
const sets = [...new Set(rows.map(setOf))];
const chance = new Map<Example, number>();
for (const s of sets) {
  const m: JudgeModel = {
    trainedOn: { cases: 0, findings: 0 },
    stop: 1,
    review: 0,
    weights: learn(told.flatMap((t, i) => (setOf(rows[i]!) === s ? [] : t))),
  };
  told.forEach((t, i) => {
    if (setOf(rows[i]!) === s) for (const e of t) chance.set(e, judge(e.f, e.standing, m));
  });
}
const at = new Map(rows.map((r, i) => [r, told[i]!]));
const cuts = Array.from({ length: 15 }, (_, i) => 0.15 + i * 0.05);
const tried = cuts.map((cut) => {
  const s = score(rows, (r) =>
    at
      .get(r)!
      .filter((e) => chance.get(e)! >= cut)
      .map((e) => e.f),
  );
  return {
    cut: Math.round(cut * 100) / 100,
    f1: Math.round(f1(s) * 1000) / 1000,
    caught: s.caught,
    falseAlarms: s.falseAlarms,
  };
});
console.table(tried);
const review = [...tried].sort((a, b) => b.f1 - a.f1 || a.cut - b.cut)[0]!.cut;
const examples = told.flat();
const right = (cut: number): number => {
  const over = examples.filter((e) => chance.get(e)! >= cut);
  return over.filter((e) => e.y).length / Math.max(1, over.length);
};
const stop = Math.max(review + 0.1, cuts.find((c) => right(c) >= 0.95) ?? 0.85);
const round = (n: number): number => Math.round(n * 1000) / 1000;
const model: JudgeModel = {
  trainedOn: { cases: rows.length, findings: examples.length },
  weights: Object.fromEntries(Object.entries(learn(examples)).map(([k, v]) => [k, round(v)])),
  stop: round(stop),
  review: round(review),
};
writeFileSync('src/safety/model/judge.json', `${JSON.stringify(model, null, 2)}\n`);
console.log(model);
