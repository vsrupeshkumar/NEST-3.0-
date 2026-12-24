/** Scoring shared by the tuning view, the judge's training and the one final measurement. */
import { readFileSync } from 'node:fs';
import type { Finding } from '../../src/safety/agents';
import type { Kind, SafetyCase } from '../../src/safety/types';

export interface Labelled {
  case: SafetyCase;
  issues: Array<{ kind: Kind; field: string; quote: string }>;
  trap?: string;
}
export const load = (paths: string[]): Labelled[] =>
  paths.flatMap((p) => JSON.parse(readFileSync(p, 'utf8')) as Labelled[]);

const group = (field: string): string => {
  const f = field.toLowerCase().replace(/\[(\d+)\]/g, '.$1');
  if (/^(?:criteria|serious)/.test(f)) return 'serious';
  return f.replace(/\.(?:value|unit)$/, '');
};
/** Right place, or right kind of error in the same part of the case. A death is both an outcome and a criterion. */
export function hits(f: Pick<Finding, 'kind' | 'field'>, i: Labelled['issues'][number]): boolean {
  if (group(f.field) === group(i.field)) return true;
  if (f.kind === i.kind) return true;
  // "X is told and Y is coded" is one mistake, whether it is filed as a wrong code or as a missing event.
  const term = (k: Kind): boolean => k === 'coding' || k === 'missing-event';
  if (term(f.kind) && term(i.kind)) return true;
  const death = (k: Kind, field: string): boolean => k === 'outcome' || field === 'criteria.death';
  return death(f.kind, f.field) && death(i.kind, i.field);
}
export interface Score {
  cases: number;
  wrong: number;
  /** Wrong cases that were raised, and clean cases that were. */
  caught: number;
  falseAlarms: number;
  issues: number;
  issuesFound: number;
  findings: number;
  findingsRight: number;
}
export function score(
  rows: Labelled[],
  look: (r: Labelled) => Array<Pick<Finding, 'kind' | 'field'>>,
): Score {
  const s: Score = {
    cases: 0,
    wrong: 0,
    caught: 0,
    falseAlarms: 0,
    issues: 0,
    issuesFound: 0,
    findings: 0,
    findingsRight: 0,
  };
  for (const r of rows) {
    const found = look(r);
    const right = found.filter((f) => r.issues.some((i) => hits(f, i)));
    s.cases++;
    s.findings += found.length;
    s.findingsRight += right.length;
    s.issues += r.issues.length;
    s.issuesFound += r.issues.filter((i) => found.some((f) => hits(f, i))).length;
    if (r.issues.length) {
      s.wrong++;
      // Raised for the right reason. A wrong case raised for a wrong reason is not a catch.
      if (right.length) s.caught++;
    } else if (found.length) s.falseAlarms++;
  }
  return s;
}
export const f1 = (s: Score): number =>
  (2 * s.caught) / Math.max(1, 2 * s.caught + s.falseAlarms + (s.wrong - s.caught));
