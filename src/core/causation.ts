/**
 * The but-for test: which decisions carried a verdict.
 *
 * A court asks "but for this, would it have happened?". Here the question has
 * an exact answer, because the plan check is deterministic: take decisions
 * away, check the plan again, and see whether the verdict changes. Nothing is
 * estimated or attributed by a model.
 *
 * It answers what a citation list does not. Two decisions that each stop a
 * plan are both cited, yet removing either one changes nothing; and a decision
 * that says the same as a cited one is not cited at all, yet keeps the verdict
 * standing.
 */
import { checkPlan, type PlanCheckInput, type PlanCheckResult, type PlanVerdict } from './planCheck';
import { resetPropositionIds } from './normalizer';

export interface ButFor {
  verdict: PlanVerdict;
  /** Without these decisions, together, the verdict is `without`. */
  set: string[];
  without: PlanVerdict;
  /** No smaller set changes the verdict. False only when the set was too large to try every smaller one. */
  smallest: boolean;
  /** Decisions that change the verdict on their own. */
  each: Array<{ decisionId: string; without: PlanVerdict }>;
}

/** Sets up to this size are searched exhaustively. */
const SEARCH_SIZE = 3;

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Every set of `size` items, in order, one at a time. */
function* combinations(items: string[], size: number, from = 0): Generator<string[]> {
  if (size === 0) {
    yield [];
    return;
  }
  for (let i = from; i <= items.length - size; i++)
    for (const rest of combinations(items, size - 1, i + 1)) yield [items[i]!, ...rest];
}

const citedBy = (r: PlanCheckResult): string[] => [
  ...r.conflicts.map((c) => c.decisionEvidenceId),
  ...r.followed.map((f) => f.decisionEvidenceId),
  ...r.disputes.flatMap((d) => d.evidenceIds),
  ...r.exceptions.flatMap((x) => [x.evidenceId, x.rule.evidenceId]),
];

/** Null when no decision carried the verdict: the plan was UNCHECKED, or no removal changes it. */
export function butForTest(input: PlanCheckInput): ButFor | null {
  const check = (without: ReadonlySet<string>): PlanCheckResult => {
    resetPropositionIds();
    return checkPlan({ ...input, record: input.record.filter((e) => !without.has(e.id)) });
  };
  const full = check(new Set());
  if (full.verdict === 'UNCHECKED') return null;

  // Take away what is cited until the verdict changes: a decision cited only once the first is
  // gone was standing behind it. Decisions never cited on the way cannot carry the verdict.
  const onRecord = new Set(input.record.map((e) => e.id));
  const carrying = new Set<string>();
  let result = full;
  while (result.verdict === full.verdict) {
    const next = citedBy(result).filter((id) => onRecord.has(id) && !carrying.has(id));
    if (next.length === 0) return null;
    for (const id of next) carrying.add(id);
    result = check(carrying);
  }

  const candidates = [...carrying].sort(byCodePoint);
  const each: ButFor['each'] = [];
  for (const id of candidates) {
    const v = check(new Set([id])).verdict;
    if (v !== full.verdict) each.push({ decisionId: id, without: v });
  }
  for (let size = 1; size <= Math.min(SEARCH_SIZE, candidates.length); size++)
    for (const set of combinations(candidates, size)) {
      const v = check(new Set(set)).verdict;
      if (v !== full.verdict) return { verdict: full.verdict, set, without: v, smallest: true, each };
    }
  return {
    verdict: full.verdict,
    set: candidates,
    without: result.verdict,
    smallest: candidates.length <= SEARCH_SIZE + 1,
    each,
  };
}
