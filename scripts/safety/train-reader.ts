/**
 * Teach what the language reader's leans are worth, group by group, and then how much the rules add to them.
 * The first is learned on the learning sets. The second is learned on C and D alone: the rules were tuned on the
 * learning sets and look better there than they are. C and D were the test of 0.22.0 and are not used as a test again.
 *
 *   npx vite-node scripts/safety/train-reader.ts [large]
 */
import { writeFileSync } from 'node:fs';
import {
  askedOf,
  fieldOf,
  signalFor,
  weigh,
  type ReaderModel,
  type ReaderName,
  type Signal,
} from '../../src/safety/reader';
import type { Finding } from '../../src/safety/agents';
import { runSwarm } from '../../src/safety/swarm';
import { readSet } from './readings';
import { hits, type Labelled } from './score';

const BY: ReaderName = process.argv[2] === 'large' ? 'large' : 'small';
const LEARN = ['training-real-1', 'training-real-2', 'training-h', 'training-i'];
const JOIN = ['heldout-c', 'heldout-d'];

interface Example {
  set: string;
  id: string;
  s: Signal;
  y: number;
  rule: number | null;
}
/** A question about one missing thing is right when the label quotes the same place in the narrative. */
function isWrong(row: Labelled, s: Signal, filed: Finding[], asked: ReadonlySet<string>): boolean {
  // A label on how often a dose was taken belongs to that question where it was asked, and to the dose where it was not.
  if (!s.field.includes('+'))
    return row.issues.some((i) => (asked.has(i.field) ? i.field : fieldOf(i.field)) === s.field);
  const spots = filed.filter((f) => askedOf(f) === s.field && f.at).map((f) => f.at!);
  return row.issues.some((i) => {
    const start = row.case.narrative.indexOf(i.quote);
    const like = s.kind === 'drug' ? i.kind === 'drug' : i.kind === 'missing-event' || i.kind === 'coding';
    return like && start >= 0 && spots.some((a) => a.start < start + i.quote.length && a.end > start);
  });
}
const examples = (sets: string[]): Example[] =>
  sets.flatMap((set) =>
    readSet(set, BY).flatMap(({ row, signals }) => {
      const { findings: found, dismissed } = runSwarm(row.case);
      const filed = [...found, ...dismissed];
      const asked = new Set(signals.map((s) => s.field));
      return signals.map((s) => ({
        set,
        id: row.case.id,
        s,
        y: isWrong(row, s, filed, asked) ? 1 : 0,
        rule: found.find((f) => signalFor(f, signals)?.field === s.field)?.chance ?? null,
      }));
    }),
  );

/** Newton's method on a small logistic regression, pulled towards `prior` with the strength of `hold`. */
function fit(x: number[][], y: number[], prior: number[], hold: number[]): number[] {
  const w = [...prior];
  for (let step = 0; step < 60; step++) {
    const g = w.map((v, j) => hold[j]! * (v - prior[j]!));
    const h = w.map((_, j) => w.map((__, k) => (j === k ? hold[j]! + 1e-6 : 0)));
    x.forEach((row, i) => {
      const p = 1 / (1 + Math.exp(-row.reduce((t, v, j) => t + v * w[j]!, 0)));
      row.forEach((a, j) => {
        g[j]! += (p - y[i]!) * a;
        row.forEach((b, k) => (h[j]![k]! += p * (1 - p) * a * b));
      });
    });
    const d = solve(h, g);
    const size = Math.min(1, 2 / Math.max(1e-9, ...d.map(Math.abs)));
    d.forEach((v, j) => (w[j]! -= size * v));
    if (Math.max(...d.map(Math.abs)) < 1e-6) break;
  }
  return w;
}
function solve(a: number[][], b: number[]): number[] {
  const m = a.map((r, i) => [...r, b[i]!]);
  m.forEach((_, i) => {
    const p = m.slice(i).reduce((t, r, k) => (Math.abs(r[i]!) > Math.abs(m[t]![i]!) ? i + k : t), i);
    [m[i], m[p]] = [m[p]!, m[i]!];
    m.forEach((r, k) => {
      if (k === i) return;
      const f = r[i]! / m[i]![i]!;
      for (let j = i; j < r.length; j++) r[j]! -= f * m[i]![j]!;
    });
  });
  return m.map((r, i) => r.at(-1)! / r[i]!);
}

function learn(all: Example[]): ReaderModel['groups'] {
  const line = (xs: Example[], prior: number[], hold: number[]): number[] =>
    fit(xs.map((e) => [1, e.s.against]), xs.map((e) => e.y), prior, hold); // prettier-ignore
  const shared = line(all, [-3, 0.5], [0.01, 0.01]);
  return Object.fromEntries(
    [...new Set(all.map((e) => e.s.group))].sort().map((g) => {
      const [bias, slope] = line(all.filter((e) => e.s.group === g), shared, [0.5, 2]); // prettier-ignore
      return [g, { bias: bias!, slope: Math.max(0, slope!) }];
    }),
  );
}
const plain = { bias: 0, reader: 1, found: 0, chance: 0 };
const base = (groups: ReaderModel['groups'], rules = plain): ReaderModel => ({
  trainedOn: { cases: 0, fields: 0 },
  groups,
  rules,
  stop: 1,
  review: 0,
});
const logit = (p: number): number => Math.log(p / (1 - p));

const all = examples(LEARN);
const joined = examples(JOIN);
const groups = learn(all);
const z = (e: Example, g: ReaderModel['groups']): number => logit(weigh(e.s, null, base(g)));
const [bias, reader, chance] = fit(
  joined.map((e) => [1, z(e, groups), e.rule ?? 0]),
  joined.map((e) => e.y),
  [0, 1, 1],
  [1, 6, 0.5],
);
const rules = { bias: bias!, reader: reader!, found: 0, chance: chance! };

/** Every set judged by groups that never saw it. */
const chances = new Map<Example, number>();
for (const set of LEARN) {
  const m = base(learn(all.filter((e) => e.set !== set)), rules);
  for (const e of all) if (e.set === set) chances.set(e, weigh(e.s, e.rule, m));
}
const own = base(groups, rules);
for (const e of joined) chances.set(e, weigh(e.s, e.rule, own));

const cuts = Array.from({ length: 13 }, (_, i) => Math.round((0.15 + i * 0.05) * 100) / 100);
const table = (sets: string[], xs: Example[]) => {
  const labelled = sets.flatMap((s) => readSet(s, BY).map((r) => r.row));
  return cuts.map((cut) => {
    let [caught, falseAlarms, findings, right] = [0, 0, 0, 0];
    for (const r of labelled) {
      const up = xs.filter((e) => e.id === r.case.id && chances.get(e)! >= cut);
      const good = up.filter((e) => r.issues.some((i) => hits({ kind: e.s.kind, field: e.s.field }, i)));
      findings += up.length;
      right += good.length;
      if (r.issues.length) caught += good.length ? 1 : 0;
      else falseAlarms += up.length ? 1 : 0;
    }
    const wrong = labelled.filter((r) => r.issues.length).length;
    return { cut, wrong, caught, clean: labelled.length - wrong, falseAlarms, findings, right, balance: Math.round(1000 * (caught / wrong - falseAlarms / (labelled.length - wrong))) / 1000 };
  }); // prettier-ignore
};
for (const s of LEARN) {
  console.log(s);
  console.table(table([s], all));
}
console.log('C and D');
console.table(table(JOIN, joined));
const everything = table([...LEARN, ...JOIN], [...all, ...joined]);
console.log('all');
console.table(everything);

const review = [...everything].sort((a, b) => b.balance - a.balance || b.cut - a.cut)[0]!.cut;
const stop = Math.max(review + 0.15, everything.find((t) => t.right / t.findings >= 0.85)?.cut ?? 0.8);
const round = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round((v as number) * 1000) / 1000])) as T;
const model: ReaderModel = {
  trainedOn: {
    cases: new Set([...all, ...joined].map((e) => e.id)).size,
    fields: all.length + joined.length,
  },
  groups: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, round(v)])),
  rules: round(rules),
  stop: Math.round(stop * 100) / 100,
  review,
};
writeFileSync(
  `src/safety/model/reader${BY === 'large' ? '-large' : ''}.json`,
  `${JSON.stringify(model, null, 2)}\n`,
);
console.log(model);
