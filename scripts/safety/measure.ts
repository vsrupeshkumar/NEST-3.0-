/**
 * How good is the swarm? Two measurements.
 *
 * 1. The held-out cases: written by people who never saw the detector, frozen by hash before it was run on them.
 * 2. Real FDA reports from a later quarter than the peer model learned from, with errors planted in them.
 *
 *   npx vite-node scripts/safety/measure.ts            work the figures out and write results.json
 *   npx vite-node scripts/safety/measure.ts --check    work them out again and fail if they differ
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { AGENTS, specialists } from '../../src/safety/agents';
import { trainedOn } from '../../src/safety/peers';
import { seriousChance } from '../../src/safety/peers';
import { standardChecks } from '../../src/safety/standard';
import { challenge, JUDGE, runSwarm, stops } from '../../src/safety/swarm';
import { READER, READERS, type Signal } from '../../src/safety/reader';
import type { SafetyCase } from '../../src/safety/types';
import { readSet } from './readings';
import { hits, score, type Score } from './score';

const DIR = 'benchmarks/safety';
const sha = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');
const frozen = JSON.parse(readFileSync(`${DIR}/frozen.json`, 'utf8')) as Record<string, string>;
for (const [path, hash] of Object.entries(frozen))
  if (sha(`${DIR}/${path}`) !== hash) throw new Error(`${path} is not the file that was frozen`);

const pct = (a: number, b: number): number => Math.round((1000 * a) / Math.max(1, b)) / 10;
/** 95% interval for a share of a small number of cases (Wilson). */
function between(k: number, n: number): [number, number] {
  const z = 1.96;
  const p = k / n;
  const mid = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  return [pct(Math.max(0, mid - half), 1), pct(Math.min(1, mid + half), 1)];
}
const say = (s: Score) => ({
  ...s,
  caughtPct: pct(s.caught, s.wrong),
  caughtBetween: between(s.caught, s.wrong),
  falseAlarmPct: pct(s.falseAlarms, s.cases - s.wrong),
  falseAlarmBetween: between(s.falseAlarms, s.cases - s.wrong),
  precisionPct: pct(s.findingsRight, s.findings),
});

/**
 * The published and the written sets were run twice: once with the rules alone, and once more after the language reader
 * was added. Only totals were seen the first time, and nothing was changed because of them but the choice to add a
 * reader. C and D were the test of 0.22.0. The reader's weighing learned from them, so its figure there is no test.
 */
const SETS = {
  published: ['heldout-real-3', 'heldout-real-4'],
  written: ['heldout-j', 'heldout-k'],
  firstRound: ['heldout-c', 'heldout-d'],
  /**
   * For 0.24.0, which added the larger reader: frozen by hash before its weighing was worked out, and scored once,
   * after that weighing was committed. "newWritten" is in the style of messy real notes.
   */
  newPublished: ['heldout-real-5'],
  newWritten: ['heldout-m'],
  /** Decided on before the new sets were scored: what the pages report is every held-out case there is, together. */
  allPublished: ['heldout-real-3', 'heldout-real-4', 'heldout-real-5'],
  allWritten: ['heldout-j', 'heldout-k', 'heldout-m'],
};
const measure = (names: string[]) => {
  const read = names.flatMap((n) => readSet(n));
  const held = read.map((r) => r.row);
  const signals = new Map<SafetyCase, Signal[]>(read.map((r) => [r.row.case, r.signals]));
  const withReader = (c: SafetyCase) => runSwarm(c, [], JUDGE, signals.get(c)!);
  // The same cases in the same order, each with what the larger reader answered.
  const byLarge = new Map(
    names.flatMap((n) => readSet(n, 'large')).map((r, i) => [held[i]!.case, r.signals]),
  );
  const withLarge = (c: SafetyCase) => runSwarm(c, [], JUDGE, byLarge.get(c)!);
  const kinds = [...new Set(held.flatMap((r) => r.issues.map((i) => i.kind)))].sort();
  const count = (run: typeof withReader) => {
    const v: Record<string, [number, number]> = { STOP: [0, 0], REVIEW: [0, 0], CLEAR: [0, 0], UNCHECKED: [0, 0] }; // prettier-ignore
    for (const r of held) v[run(r.case).verdict]![r.issues.length ? 0 : 1]++;
    return v;
  };
  return {
    standardChecks: say(
      score(held, (r) =>
        standardChecks(r.case).map((e) => ({ kind: 'seriousness' as const, field: e.field })),
      ),
    ),
    specialistsAlone: say(score(held, (r) => specialists(r.case).flatMap((s) => s.found))),
    withChallenger: say(score(held, (r) => challenge(specialists(r.case).flatMap((s) => s.found)).standing)),
    fullSwarm: say(score(held, (r) => runSwarm(r.case).findings)),
    withReader: say(score(held, (r) => withReader(r.case).findings)),
    /** Only the findings it is sure enough of to stop a case. */
    withReaderStops: say(score(held, (r) => withReader(r.case).findings.filter((f) => stops(f)))),
    withLargeReader: say(score(held, (r) => withLarge(r.case).findings)),
    withLargeReaderStops: say(score(held, (r) => withLarge(r.case).findings.filter((f) => stops(f)))),
    byKind: Object.fromEntries(
      kinds.map((k) => {
        const all = held.flatMap((r) => r.issues.filter((i) => i.kind === k).map((i) => ({ r, i })));
        const foundBy = (run: typeof withReader) =>
          all.filter(({ r, i }) => run(r.case).findings.some((f) => hits(f, i))).length;
        return [
          k,
          {
            issues: all.length,
            found: foundBy(runSwarm),
            withReader: foundBy(withReader),
            withLargeReader: foundBy(withLarge),
          },
        ];
      }),
    ),
    /** With the small reader, and with the large one. Wrong cases, then clean ones. */
    verdicts: count(withReader),
    verdictsLarge: count(withLarge),
  };
};
const blind = {
  published: measure(SETS.published),
  written: measure(SETS.written),
  firstRound: measure(SETS.firstRound),
  newPublished: measure(SETS.newPublished),
  newWritten: measure(SETS.newWritten),
  allPublished: measure(SETS.allPublished),
  allWritten: measure(SETS.allWritten),
};

// ---------------------------------------------------------------- real reports

type Row = [number, string[], 'F' | 'M' | null, number | null, string[], Array<[string, number | null]>];
const rows = gunzipSync(readFileSync(`${DIR}/faers/later.jsonl.gz`))
  .toString()
  .split('\n')
  .map((l) => JSON.parse(l) as Row);
const asCase = (r: Row, i: number): SafetyCase => ({
  id: String(i), received: '2026-06-30', serious: r[0] === 1, criteria: {}, narrative: '',
  patient: { ...(r[3] === null ? {} : { age: r[3] }), ...(r[2] === null ? {} : { sex: r[2] === 'F' ? 'female' as const : 'male' as const }) },
  reactions: r[4].map((term) => ({ term })),
  drugs: r[5].filter(([, mg]) => mg !== null).map(([name, mg]) => ({ name, role: 'suspect' as const, dose: mg!, unit: 'mg' })),
}); // prettier-ignore
const cases = rows.map(asCase);
const peers = AGENTS.find((a) => a.id === 'peers')!;
const raised = (c: SafetyCase, kind: string): boolean =>
  peers
    .inspect(c, { text: '', sentences: [], startYear: undefined, ownRelative: new Set() })
    .some((f) => f.kind === kind);

const scored = cases.flatMap((c) => {
  const p = seriousChance(c);
  return p ? [{ p: p.chance, y: c.serious ? 1 : 0 }] : [];
});
const order = [...scored].sort((a, b) => a.p - b.p);
let [rank, i] = [0, 0];
while (i < order.length) {
  let j = i;
  while (j < order.length && order[j]!.p === order[i]!.p) j++;
  for (let k = i; k < j; k++) if (order[k]!.y) rank += (i + j + 1) / 2;
  i = j;
}
const pos = scored.filter((s) => s.y).length;
const auc = (rank - (pos * (pos + 1)) / 2) / (pos * (scored.length - pos));
const share = pos / scored.length;
const share4 = (n: number): number => Math.round(n * 1e4) / 1e4;

const tryOut = (from: SafetyCase[], kind: string, spoil: (c: SafetyCase) => SafetyCase) => {
  const caught = from.filter((c) => raised(spoil(c), kind)).length;
  return { planted: from.length, caught, caughtPct: pct(caught, from.length) };
};
const quietOn = (from: SafetyCase[], kind: string) => {
  const n = from.filter((c) => raised(c, kind)).length;
  return { untouched: from.length, raised: n, raisedPct: pct(n, from.length) };
};
const dosed = cases.filter((c) => c.drugs.length > 0).map((c) => ({ ...c, drugs: c.drugs.slice(0, 1) }));
const times =
  (k: number) =>
  (c: SafetyCase): SafetyCase => ({ ...c, drugs: c.drugs.map((d) => ({ ...d, dose: d.dose! * k })) });
const sexed = cases.filter(
  (c) =>
    c.patient.sex &&
    raised({ ...c, patient: { ...c.patient, sex: 'male' } }, 'patient') !==
      raised({ ...c, patient: { ...c.patient, sex: 'female' } }, 'patient'),
);
const died = rows.filter((r) =>
  r[4].some((t) =>
    /^(?:Death|Sudden death|Cardiac death|Sudden cardiac death|Completed suicide|Death neonatal)$/.test(t),
  ),
);
const real = {
  source: 'FDA FAERS quarterly files, public domain: learned from 2025 Q4, tested on 2026 Q2 reports whose case number was not in 2025 Q4',
  learnedFrom: trainedOn,
  tested: rows.length,
  seriousness: {
    scored: scored.length, seriousPct: pct(pos, scored.length), auc: share4(auc),
    brier: share4(scored.reduce((s, x) => s + (x.p - x.y) ** 2, 0) / scored.length), brierOfAlwaysGuessingTheShare: share4(share * (1 - share)),
    tickRemoved: tryOut(cases.filter((c) => c.serious), 'seriousness', (c) => ({ ...c, serious: false })),
    leftAlone: quietOn(cases.filter((c) => !c.serious), 'seriousness'),
  },
  dose: { timesTen: tryOut(dosed, 'dose', times(10)), timesThousand: tryOut(dosed, 'dose', times(1000)), leftAlone: quietOn(dosed, 'dose') },
  sex: {
    note: 'only reports with a term of the body’s own sex',
    flipped: tryOut(sexed, 'patient', (c) => ({ ...c, patient: { ...c.patient, sex: c.patient.sex === 'male' ? 'female' : 'male' } })),
    leftAlone: quietOn(sexed, 'patient'),
  },
  deathCodedButNotTicked: { withADeathTerm: died.length, notTicked: died.filter((r) => !r[1].includes('DE')).length },
}; // prettier-ignore

const results = {
  judge: JUDGE.trainedOn,
  reader: READER.trainedOn,
  largeReader: READERS.large.trainedOn,
  blind,
  real,
};
const text = `${JSON.stringify(results, null, 2)}\n`;
if (process.argv.includes('--check')) {
  if (readFileSync(`${DIR}/results.json`, 'utf8') !== text)
    throw new Error('the figures are not the ones in results.json');
  console.log('results.json holds: every figure was worked out again and is the same');
} else {
  writeFileSync(`${DIR}/results.json`, text);
  console.log(text);
}
