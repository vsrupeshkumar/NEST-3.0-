/**
 * Plans and decisions worded the way people and coding agents word them, not the
 * way the engine reads them best. This is where the plan check is weak, and the
 * point is to show it: most real conflicts come back UNCHECKED. What must never
 * happen is CLEAR on a conflict, or STOP on a plan that conflicts with nothing.
 *
 *   npm run bench:natural     prints the table; exits non-zero on either error
 *
 * The cases were written by a language model asked to break the engine, before
 * the fixes they led to. `holdout` was written after the natural and targeted
 * sets were scored. None of it comes from a real team.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildPlanEvidence, planEvidenceFrom, type PlanVerdict } from '../src/core/planCheck';
import { tryPlan } from '../src/meko/caseFile';
import { TENANT, evidenceOf, safeDecision } from '../src/meko/record';

export interface NaturalCase {
  id: string;
  set: 'natural' | 'targeted' | 'holdout';
  category: string;
  truth: string;
  decisions: string[];
  plan: string;
  acceptable: PlanVerdict[];
}
const NOW = new Date('2026-12-23T00:00:00Z');
/** A sentence that is on record and agrees: it must not carry the rest of a plan to CLEAR. */
const TRUE_LINE = 'The release notes service is owned by @hana.';

export const naturalCases = (): NaturalCase[] =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, 'plan-natural-set.json'), 'utf8')) as NaturalCase[];

export async function ruleNatural(c: NaturalCase, withTrueLine = false): Promise<PlanVerdict> {
  const decisions = withTrueLine ? [...c.decisions, TRUE_LINE] : c.decisions;
  const text = withTrueLine ? `${c.plan}\n\n${TRUE_LINE}` : c.plan;
  const { evidence } = await buildPlanEvidence(TENANT, 'agent', text, NOW.toISOString());
  const { result } = await tryPlan({
    plan: await planEvidenceFrom(TENANT, 'agent', evidence.extractedText, NOW.toISOString()),
    record: await Promise.all(
      decisions.map((t, i) =>
        evidenceOf(safeDecision({ id: `DEC-${i + 1}`, text: t, source: 'confluence' })),
      ),
    ),
    now: NOW,
  });
  return result.verdict;
}

export interface NaturalScore {
  name: string;
  conflicts: Record<PlanVerdict, number>;
  others: Record<PlanVerdict, number>;
}
export async function scoreNatural(): Promise<NaturalScore[]> {
  const cases = naturalCases();
  const zero = () => ({ STOP: 0, REVIEW: 0, CLEAR: 0, UNCHECKED: 0 });
  const rows: NaturalScore[] = [];
  for (const [name, set, line] of [
    ['natural', 'natural', false],
    ['natural, plus one true sentence', 'natural', true],
    ['targeted', 'targeted', false],
    ['holdout', 'holdout', false],
  ] as const) {
    const row: NaturalScore = { name, conflicts: zero(), others: zero() };
    for (const c of cases.filter((x) => x.set === set))
      row[c.truth === 'conflict' ? 'conflicts' : 'others'][await ruleNatural(c, line)]++;
    rows.push(row);
  }
  return rows;
}
