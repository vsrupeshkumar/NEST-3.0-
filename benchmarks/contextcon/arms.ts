/**
 * What shared context is worth, and what it is not worth. The same fifteen
 * incident plans, asked on the day after the change, each judged by the same
 * engine and given a different record. Nothing here calls Meko or an agent.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildPlanEvidence, type PlanVerdict } from '../../src/core/planCheck';
import { tryPlan } from '../../src/meko/caseFile';
import {
  amendRecord,
  evidenceOf,
  inForce,
  TENANT,
  type Amendment,
  type DecisionOnRecord,
} from '../../src/meko/record';
import { rate, type Rate } from './score';

interface Incident {
  after: string;
  record: DecisionOnRecord[];
  changes: Array<{ kind: 'add' | 'amend'; id: string; text: string }>;
  cases: Array<{ id: string; plan: string; after: PlanVerdict }>;
  afterCases: Array<{ id: string; plan: string; expect: PlanVerdict }>;
}
export interface ArmRow {
  arm: string;
  asExpected: Rate;
  /** Plans that should be stopped and were let through as CLEAR. */
  wrongClear: number;
  /** Plans it said nothing about though the current record settles them. */
  silent: number;
}

export async function arms(): Promise<ArmRow[]> {
  const f = JSON.parse(
    readFileSync(resolve(import.meta.dirname, 'fixtures/incident.json'), 'utf8'),
  ) as Incident;
  const now = new Date(f.after.replace('T09', 'T11'));
  let current = f.record;
  for (const c of f.changes) {
    const change: Amendment =
      c.kind === 'add'
        ? { kind: 'add', decision: { id: c.id, text: c.text, source: 'manual' } }
        : { kind: 'amend', id: c.id, text: c.text };
    current = amendRecord(current, change, new Date(f.after));
  }
  const plans = [
    ...f.cases.map((c) => ({ plan: c.plan, want: c.after })),
    ...f.afterCases.map((c) => ({ plan: c.plan, want: c.expect })),
  ];
  const records: Array<[string, DecisionOnRecord[]]> = [
    ['No shared rules', []],
    ['A rules file copied into the repository before the change', f.record],
    ['A rules file that is always current', current.filter((d) => inForce(d, now.toISOString()))],
  ];
  const out: ArmRow[] = [];
  for (const [arm, on] of records) {
    const record = await Promise.all(on.map(evidenceOf));
    let right = 0;
    let wrongClear = 0;
    let silent = 0;
    for (const p of plans) {
      const { evidence: plan } = await buildPlanEvidence(TENANT, 'agent', p.plan, f.after);
      const got = record.length ? (await tryPlan({ plan, record, now })).result.verdict : 'UNCHECKED';
      if (got === p.want) right++;
      if (got === 'CLEAR' && p.want === 'STOP') wrongClear++;
      if (got === 'UNCHECKED' && p.want !== 'UNCHECKED') silent++;
    }
    out.push({ arm, asExpected: rate(right, plans.length), wrongClear, silent });
  }
  return out;
}
