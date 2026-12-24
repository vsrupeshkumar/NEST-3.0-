/**
 * The same mistake in case after case is not a slip of one person. It is a form, a habit or a mapping that needs
 * fixing, and fixing it stops the next hundred. Counts findings of one sort over a file, and says what they share.
 */
import { groupOf } from './reader';
import type { Decisions, Row } from './worklist';
import { keyOf } from './worklist';
import type { Kind } from './types';

export interface Pattern {
  kind: Kind;
  /** The field it is about, without the number of the drug or the event. */
  field: string;
  cases: string[];
  /** The one thing most of these cases have in common and most others do not. */
  shares: string | null;
}
const WORDS: Record<Kind, string> = {
  seriousness: 'a reason for seriousness is not ticked right', 'missing-event': 'an event is told and not coded', coding: 'the coded event is not the one told',
  outcome: 'the outcome is not the one told', timeline: 'a date is not the one told', dose: 'a dose, unit or route is not the one told',
  drug: 'a drug is told and not listed, or has the wrong part', action: 'what was done with the drug is not what was told',
  patient: 'the age, sex or weight is not the one told', lab: 'a lab result is not the one told', duplicate: 'the case came in before',
}; // prettier-ignore
export const patternWords = (p: Pattern): string =>
  `In ${p.cases.length} cases ${WORDS[p.kind]}${p.shares ? `, most of them ${p.shares}` : ''}: ${p.cases.join(', ')}.`;
/** Enough cases, and enough of the file, to be more than bad luck. */
const FEWEST = 4;
const SHARE = 0.05;
/** Fewer cases than this agree on something by chance too often. */
const ENOUGH = 5;

function traits(r: Row): string[] {
  const c = r.case;
  return [
    ...(c.country ? [`from ${c.country}`] : []),
    ...(c.reporter ? [`reported by a ${c.reporter.replaceAll('-', ' ')}`] : []),
    ...new Set(c.drugs.filter((d) => d.role !== 'concomitant').map((d) => `about ${d.name.toLowerCase()}`)),
  ];
}
export function patternsOf(rows: readonly Row[], decided: Decisions): Pattern[] {
  const by = new Map<string, { kind: Kind; field: string; cases: Set<Row> }>();
  for (const r of rows)
    for (const f of r.result?.findings ?? []) {
      if (f.kind === 'duplicate' || decided[r.case.id]?.[keyOf(f)] === 'not') continue;
      const field = f.field.startsWith('criteria') ? f.field : groupOf(f.field);
      const at = by.get(`${f.kind}|${field}`) ?? { kind: f.kind, field, cases: new Set<Row>() };
      at.cases.add(r);
      by.set(`${f.kind}|${field}`, at);
    }
  const everyTrait = rows.flatMap(traits);
  const count = (xs: string[], t: string): number => xs.filter((x) => x === t).length;
  return [...by.values()]
    .filter((p) => p.cases.size >= Math.max(FEWEST, SHARE * rows.length))
    .map((p) => {
      const mine = [...p.cases].flatMap(traits);
      const [best] = [...new Set(mine)]
        .map((t) => ({ t, here: count(mine, t) / p.cases.size, all: count(everyTrait, t) / rows.length }))
        .filter((x) => x.here >= 0.6 && x.here >= 2 * x.all)
        .sort((a, b) => b.here / b.all - a.here / a.all);
      return {
        kind: p.kind,
        field: p.field,
        cases: [...p.cases].map((r) => r.case.id),
        shares: p.cases.size >= ENOUGH ? (best?.t ?? null) : null,
      };
    })
    .sort((a, b) => b.cases.length - a.cases.length || a.field.localeCompare(b.field));
}
