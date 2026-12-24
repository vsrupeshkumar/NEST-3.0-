/**
 * The reader test, scored without knowing the view.
 *
 *   npm run report:readers -- --sheet DIR    writes DIR/scores.json to fill in: answers in mixed order, no view shown
 *   npm run report:readers -- DIR            reads the sessions and the filled-in scores, and prints totals only
 *
 * DIR holds the files readers saved. Keep it out of the repository.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { WITHIN, type Answer, type Session } from '../../src/frontend/meko/study';
import { rate, type Rate } from './score';

export interface Scored {
  key: string;
  caseId: string;
  answers: Answer['answers'];
  /** Set by a person: is each answer right? Null until then. */
  right: [boolean | null, boolean | null, boolean | null];
}
const keyOf = (reader: number, caseId: string) =>
  createHash('sha256').update(`${reader}/${caseId}`).digest('hex').slice(0, 10);

export function sheet(sessions: Session[]): Scored[] {
  return sessions
    .flatMap((s) =>
      s.items.map((x) => ({
        key: keyOf(s.reader, x.caseId),
        caseId: x.caseId,
        answers: x.answers,
        right: [null, null, null] as Scored['right'],
      })),
    )
    .sort((a, b) => (a.key < b.key ? -1 : 1));
}

/** Explained means questions 1 and 2 are both right. Running out of time counts, as a miss. */
export function readers(sessions: Session[], scores: Scored[]) {
  const ids = sessions.map((s) => s.reader);
  if (new Set(ids).size !== ids.length) throw new Error('Two files have the same reader number.');
  const by = new Map(scores.map((s) => [s.key, s.right]));
  const all = sessions.flatMap((s) =>
    s.items.map((x) => {
      const right = by.get(keyOf(s.reader, x.caseId));
      if (!right || right.some((r) => r === null))
        throw new Error(`Case ${x.caseId} has an answer nobody scored.`);
      return {
        ...x,
        reader: s.reader,
        explained: Boolean(right[0] && right[1]) && !x.timedOut,
        third: right[2]!,
      };
    }),
  );
  const view = (v: 'A' | 'B') => {
    const xs = all.filter((x) => x.view === v);
    const times = xs
      .filter((x) => x.explained)
      .map((x) => x.seconds)
      .sort((a, b) => a - b);
    return {
      inTwoMinutes: rate(xs.filter((x) => x.explained && x.seconds <= WITHIN).length, xs.length),
      explained: rate(xs.filter((x) => x.explained).length, xs.length),
      whatWouldChangeIt: rate(xs.filter((x) => x.third).length, xs.length),
      medianSecondsWhenRight: times.length ? times[Math.floor((times.length - 1) / 2)]! : null,
    };
  };
  const first = all.filter((x) => x.position === 1);
  return {
    readers: sessions.length,
    A: view('A'),
    B: view('B'),
    firstCase: rate(first.filter((x) => x.explained && x.seconds <= WITHIN).length, first.length),
  };
}

const dir =
  process.argv
    .slice(2)
    .filter((a) => !a.startsWith('--') && !a.endsWith('.ts'))
    .at(-1) ?? '';
if (
  process.argv.some((a) => a.endsWith('readers.ts')) ||
  process.env.npm_lifecycle_event === 'report:readers'
) {
  const files = dir && existsSync(dir) ? readdirSync(dir).filter((f) => /^reader-\d+\.json$/.test(f)) : [];
  const sessions = files.map((f) => JSON.parse(readFileSync(resolve(dir, f), 'utf8')) as Session);
  const scores = resolve(dir, 'scores.json');
  if (sessions.length === 0) console.log('No human results collected.');
  else if (process.argv.includes('--sheet')) {
    if (existsSync(scores)) throw new Error(`${scores} is already there. Move it first.`);
    writeFileSync(scores, `${JSON.stringify(sheet(sessions), null, 2)}\n`);
    console.log(`Wrote ${scores}. Set each "right" to true or false, using docs/contextcon/READER_TEST.md.`);
  } else {
    const r = readers(sessions, JSON.parse(readFileSync(scores, 'utf8')) as Scored[]);
    const f = (x: Rate) => `${x.n}/${x.of}`;
    console.log(`${r.readers} readers.`);
    for (const v of ['A', 'B'] as const)
      console.log(`${v === 'A' ? 'Trace alone' : 'With the explanation'}: explained in two minutes ${f(r[v].inTwoMinutes)}, at all ${f(r[v].explained)}, said what would change it ${f(r[v].whatWouldChangeIt)}, median ${r[v].medianSecondsWhenRight ?? 'N/A'} s when right.`); // prettier-ignore
    console.log(`First case, in two minutes: ${f(r.firstCase)}.`);
  }
}
