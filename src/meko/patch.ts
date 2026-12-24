/**
 * What is known about the code, kept apart from what is known about the plan. A
 * plan that agrees with the policy says nothing about the patch: only a test
 * that ran does, and only for the exact bytes it ran on.
 *
 * Three separate questions, never folded into one verdict: does the plan agree,
 * did the code pass, and has a person approved it. Browser-safe.
 */
import type { PlanVerdict } from '../core/planCheck';

export interface ContractRow {
  cents: number;
  environment: string;
  expect: boolean;
  got: unknown;
  pass: boolean;
}
export type CodeStatus = 'passed' | 'failed' | 'not-run';
export interface PatchEvidence {
  /** What the test ran on, each by SHA-256. A result holds for these and nothing else. */
  source: string;
  contract: string;
  evaluator: string;
  decision: string;
  status: CodeStatus;
  rows: ContractRow[];
  /** Why there is no result. Never a pass. */
  problem: string | null;
}
export interface PatchView {
  plan: PlanVerdict;
  code: CodeStatus;
  /** A person's, and only ever set by one. */
  approval: 'waiting' | 'given';
  words: string;
}

const PLAN: Record<PlanVerdict, string> = {
  CLEAR: 'Plan agrees.',
  STOP: 'Plan breaks a decision.',
  REVIEW: 'Plan needs a person.',
  UNCHECKED: 'Plan was not checked.',
};
const dollars = (cents: number) =>
  `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** `current` is what is on disk now: evidence for other bytes is not evidence. */
export function patchView(
  plan: PlanVerdict,
  e: PatchEvidence | null,
  current: { source: string; decision: string },
  approval: PatchView['approval'] = 'waiting',
): PatchView {
  const see = (code: CodeStatus, words: string): PatchView => ({
    plan,
    code,
    approval,
    words: `${PLAN[plan]} ${words}`,
  });
  if (!e) return see('not-run', 'Code has not been tested.');
  if (e.source !== current.source)
    return see('not-run', 'Code has changed since it was tested, so that result no longer counts.');
  if (e.decision !== current.decision)
    return see('not-run', `Code was tested against ${e.decision}, not ${current.decision}.`);
  if (e.status === 'not-run' || e.rows.length === 0)
    return see('not-run', `Code has not been tested: ${e.problem ?? 'no case ran'}.`);
  const bad = e.rows.filter((r) => !r.pass);
  if (bad.length === 0) return see('passed', `Code passed all ${e.rows.length} boundary cases.`);
  const first = bad[0]!;
  return see(
    'failed',
    `Code failed ${bad.length} of ${e.rows.length} boundary cases, first at ${dollars(first.cents)} in ${first.environment}: ` +
      `approval ${first.expect ? 'required' : 'not required'}, code says ${first.got === true ? 'required' : 'not required'}.`,
  );
}
