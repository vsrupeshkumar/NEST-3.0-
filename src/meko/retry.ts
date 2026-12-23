/**
 * One past case under a changed record. Browser-safe: the command line, the
 * court and the web page all use this.
 *
 * A ruling can rest on what was not there: a plan passes as UNCHECKED because
 * nobody had decided anything. The list of what it read can never name a
 * decision written later. So a case is tried again on what it read plus
 * everything that changed since, and any difference is due to the change.
 */
import { planEvidenceFrom, type PlanCheckResult, type PlanVerdict } from '../core/planCheck';
import { butForTest } from '../core/causation';
import { STRICTNESS, missedDecisions, tryPlan, type CaseFile } from './caseFile';
import { TENANT, evidenceOf, inForce, sameDecision, type DecisionOnRecord } from './record';

/** The ids of the decisions that differ between two records: added, ended, reworded or gone. */
export function changedIds(
  before: readonly DecisionOnRecord[],
  after: readonly DecisionOnRecord[],
): Set<string> {
  const old = new Map(before.map((d) => [d.id, d]));
  const out = new Set<string>();
  for (const d of after) {
    const was = old.get(d.id);
    if (!was || !sameDecision(was, d)) out.add(d.id);
    old.delete(d.id);
  }
  for (const id of old.keys()) out.add(id);
  return out;
}

export interface Retried {
  verdict: PlanVerdict;
  receipt: string;
  result: PlanCheckResult;
  /** The decisions it was tried on. */
  record: DecisionOnRecord[];
  /** The changed decisions the difference is due to; empty when the verdict is the same. */
  because: string[];
}

/** What a retrial needs from a past case. */
export type PastRuling = Pick<
  CaseFile,
  'author' | 'plan' | 'verdict' | 'vocabulary' | 'but_for' | 'as_of'
> & {
  record: ReadonlyArray<{ id: string }>;
};

export async function retryCase(
  file: PastRuling,
  edited: ReadonlySet<string>,
  record: readonly DecisionOnRecord[],
  now: Date,
): Promise<Retried> {
  const at = now.toISOString();
  const read = new Set(file.record.map((d) => d.id));
  // A decision also changes by its own dates: it comes into force, or ends, with nobody touching it.
  const changed = new Set([
    ...edited,
    ...record.filter((d) => inForce(d, file.as_of) !== inForce(d, at)).map((d) => d.id),
  ]);
  const standing = record.filter((d) => inForce(d, at));
  let slice = standing.filter((d) => read.has(d.id) || changed.has(d.id));
  let evidence = await Promise.all(slice.map(evidenceOf));
  const plan = await planEvidenceFrom(TENANT, file.author, file.plan, at);
  const vocabulary = file.vocabulary;
  let { result, receipt } = await tryPlan({ plan, record: evidence, now, vocabulary });
  if (STRICTNESS[result.verdict] < STRICTNESS[file.verdict]) {
    // Before a ruling is softened: another decision may still forbid the plan, one the old ruling never needed.
    const whole = await tryPlan({
      plan,
      record: await Promise.all(standing.map(evidenceOf)),
      now,
      vocabulary,
    });
    const missed = missedDecisions(whole.result, result.verdict, new Set(slice.map((d) => d.id)));
    if (missed.length > 0) {
      slice = standing.filter((d) => slice.includes(d) || missed.includes(d.id));
      evidence = await Promise.all(slice.map(evidenceOf));
      ({ result, receipt } = await tryPlan({ plan, record: evidence, now, vocabulary }));
    }
  }
  let because: string[] = [];
  if (result.verdict !== file.verdict) {
    // A decision now in force that carries the new verdict, or one that carried the old and is gone.
    const cause = butForTest({
      tenantId: TENANT,
      plan,
      record: evidence,
      now,
      vocabulary: file.vocabulary,
    });
    const here = new Set(slice.map((d) => d.id));
    because = [
      ...new Set([...(file.but_for?.set ?? []).filter((id) => !here.has(id)), ...(cause?.set ?? [])]),
    ].filter((id) => changed.has(id));
    if (because.length === 0) because = [...changed].filter((id) => read.has(id) || here.has(id));
  }
  return { verdict: result.verdict, receipt, result, record: slice, because };
}
