/** A whole file of cases: checked, put in the order a person should take them, and written out again with what was decided. */
import type { SafetyCase } from './types';
import type { Signal } from './reader';
import { AGENT_NAMES, JUDGE, runSwarm, type Ruled, type SwarmResult, type Verdict } from './swarm';

export interface Row {
  case: SafetyCase;
  /** Null when a field held something that could not be read. */
  result: SwarmResult | null;
  /** The last day of the 15 in which a serious case is normally reported, when it is or may be serious. */
  due: string | null;
}
export type Decision = 'real' | 'not';
/** By case, then by finding (`keyOf`). */
export type Decisions = Record<string, Record<string, Decision>>;

const ORDER: Record<Verdict, number> = { STOP: 0, REVIEW: 1, UNCHECKED: 2, CLEAR: 3 };
const REPORT_DAYS = 15;
export const keyOf = (f: Pick<Ruled, 'agent' | 'field' | 'claim'>): string =>
  `${f.agent}|${f.field}|${f.claim}`;

function dueOf(c: SafetyCase, r: SwarmResult): string | null {
  if (!c.serious && !r.findings.some((f) => f.kind === 'seriousness')) return null;
  const from = Date.parse(`${c.received}T00:00:00Z`);
  return Number.isNaN(from) ? null : new Date(from + REPORT_DAYS * 86_400_000).toISOString().slice(0, 10);
}
/** A case that cannot be read stays on the list, near the top, so it is never taken for a clear one. */
export function checkOne(
  c: SafetyCase,
  file: readonly SafetyCase[],
  reading: readonly Signal[] | null = null,
): Row {
  try {
    const result = runSwarm(c, file, JUDGE, reading);
    return { case: c, result, due: dueOf(c, result) };
  } catch {
    return { case: c, result: null, due: null };
  }
}
export function ranked(rows: readonly Row[]): Row[] {
  const place = (r: Row): number => (r.result ? ORDER[r.result.verdict] : 0.5);
  const top = (r: Row): number => r.result?.findings[0]?.chance ?? 0;
  return [...rows].sort(
    (a, b) => place(a) - place(b) || (a.due ?? '9').localeCompare(b.due ?? '9') || top(b) - top(a) || a.case.id.localeCompare(b.case.id),
  ); // prettier-ignore
}
export const tally = (rows: readonly Row[]): Record<Verdict, number> => {
  const n = { STOP: 0, REVIEW: 0, CLEAR: 0, UNCHECKED: 0 };
  for (const r of rows) n[r.result?.verdict ?? 'UNCHECKED']++;
  return n;
};

/** Quoted, and never read as a formula by a spreadsheet, whatever a narrative starts with. */
const cell = (x: string | number): string => {
  const s = String(x);
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};
const SAID: Record<Decision, string> = { real: 'Real error', not: 'Not an error' };
export function toCsv(rows: readonly Row[], decided: Decisions): string {
  const head = [
    'Case',
    'Ruling',
    'Due if serious',
    'Agent',
    'Field',
    'Finding',
    'Quote',
    'Chance',
    'Decision',
  ];
  const lines = rows.flatMap((r) => {
    const start = [r.case.id, r.result?.verdict ?? 'UNREADABLE', r.due ?? ''];
    const found = r.result?.findings ?? [];
    if (!found.length) return [[...start, '', '', '', '', '', '']];
    return found.map((f) => {
      const d = decided[r.case.id]?.[keyOf(f)];
      return [
        ...start,
        AGENT_NAMES[f.agent],
        f.field,
        f.claim,
        f.quote ?? '',
        f.chance.toFixed(2),
        d ? SAID[d] : '',
      ];
    });
  });
  return [head, ...lines].map((l) => l.map(cell).join(',')).join('\r\n');
}
