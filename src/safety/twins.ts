/**
 * The same case, sent in twice: a hospital and the patient's daughter each report it, and it is counted as two.
 * Two cases are compared on what a second reporter would still get right. A match on something rare says more
 * than a match on something common.
 */
import { conceptOf } from './lexicon';
import type { SafetyCase } from './types';

export interface Twin {
  other: string;
  /** 0 to 1. */
  score: number;
  same: string[];
  differs: string[];
}
const years = (c: SafetyCase): number | null =>
  c.patient.age === undefined
    ? null
    : c.patient.age * { year: 1, month: 1 / 12, week: 7 / 365, day: 1 / 365 }[c.patient.ageUnit ?? 'year'];
const apart = (a?: string, b?: string): number | null =>
  a && b ? Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000 : null;
const suspects = (c: SafetyCase): string[] =>
  c.drugs.filter((d) => d.role !== 'concomitant').map((d) => d.name.toLowerCase().split(' ')[0]!);
const terms = (c: SafetyCase): string[] => c.reactions.map((r) => conceptOf(r.term) ?? r.term);

export function compare(a: SafetyCase, b: SafetyCase): Twin | null {
  const drug = suspects(a).filter((d) => suspects(b).includes(d));
  const event = terms(a).filter((t) => terms(b).includes(t));
  if (!drug.length || !event.length) return null;
  if (a.patient.sex && b.patient.sex && a.patient.sex !== b.patient.sex) return null;
  const same = [`${drug[0]!}`, `${event[0]!}`];
  const differs: string[] = [];
  let score = 0.2 + Math.min(0.1, 0.05 * (event.length - 1));
  const weigh = (gap: number | null, near: number, far: number, worth: number, what: string): void => {
    if (gap === null) return;
    if (gap <= near) [score] = [score + worth, same.push(what)];
    else if (gap > far) [score] = [score - worth, differs.push(what)];
  };
  const [x, y] = [years(a), years(b)];
  weigh(x === null || y === null ? null : Math.abs(x - y), 1, 3, 0.2, 'age');
  weigh(apart(a.reactions[0]?.onset, b.reactions[0]?.onset), 1, 14, 0.25, 'day it began');
  const first = (c: SafetyCase): string | undefined => c.drugs.find((d) => d.role !== 'concomitant')?.start;
  weigh(apart(first(a), first(b)), 1, 30, 0.2, 'first day of the drug');
  const [w, v] = [a.patient.weightKg, b.patient.weightKg];
  weigh(w === undefined || v === undefined ? null : Math.abs(w - v), 1.5, 8, 0.15, 'weight');
  if (a.country && b.country) weigh(a.country === b.country ? 0 : 99, 0, 1, 0.05, 'country');
  if (a.patient.sex && b.patient.sex) [score] = [score + 0.05, same.push('sex')];
  return { other: b.id, score: Math.max(0, Math.min(1, score)), same, differs };
}
export const TWIN_CUT = 0.6;
export const twinsOf = (c: SafetyCase, others: readonly SafetyCase[]): Twin[] =>
  others.filter((o) => o.id !== c.id).flatMap((o) => compare(c, o) ?? []).filter((t) => t.score >= TWIN_CUT).sort((a, b) => b.score - a.score); // prettier-ignore
