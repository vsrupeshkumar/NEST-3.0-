/**
 * A way through a STOP: the plan with the decision's own words in place of each
 * sentence that breaks it, checked again before anyone is shown it.
 *
 * It is found by trying, not suggested by a model, so it can say what the
 * changed plan comes to. It never makes up new work: every word is the plan's
 * or the record's. Browser-safe.
 */
import { checkPlan, type PlanCheckInput, type PlanVerdict } from './planCheck';
import { extractCondition } from './conditions';
import { resetPropositionIds } from './normalizer';

export interface WayThrough {
  swaps: Array<{
    planQuote: string;
    decisions: Array<{ id: string; quote: string }>;
    /** Set when only the figure had to change: the plan's own sentence with the decision's bound in it. */
    revised?: string;
  }>;
  /** The whole plan with the swaps made. */
  plan: string;
  /** What that plan comes to. Never STOP. */
  verdict: Exclude<PlanVerdict, 'STOP'>;
}

/** A sentence put right can bring out another conflict, so it is tried again a few times. */
const ROUNDS = 4;

/**
 * The plan's sentence with only its bound put right, or null when that is not
 * the whole of what is wrong. Everything else the sentence says is kept.
 */
function onlyTheFigure(
  planQuote: string,
  decisions: ReadonlyArray<{ quote: string }>,
  plan: string,
  check: (text: string) => {
    conflicts: ReadonlyArray<{ planQuote: string }>;
    followed: ReadonlyArray<{ planQuote: string }>;
  },
): string | null {
  if (decisions.length !== 1) return null;
  const old = extractCondition(planQuote)?.phrase.trim();
  const now = extractCondition(decisions[0]!.quote)?.phrase.trim();
  if (!old || !now || old === now || !planQuote.includes(old)) return null;
  const revised = planQuote.replace(old, () => now);
  const r = check(plan.replaceAll(planQuote, () => revised));
  return r.followed.some((f) => f.planQuote === revised) && !r.conflicts.some((c) => c.planQuote === revised)
    ? revised
    : null;
}

/** Null when the plan is not stopped, or when following the record still comes to STOP. */
export function wayThrough(input: PlanCheckInput): WayThrough | null {
  const check = (extractedText: string) => {
    resetPropositionIds();
    return checkPlan({ ...input, plan: { ...input.plan, extractedText } });
  };
  let plan = input.plan.extractedText;
  let result = check(plan);
  if (result.verdict !== 'STOP') return null;
  const swaps: WayThrough['swaps'] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const broken = new Map<string, Map<string, string>>();
    for (const c of result.conflicts) {
      if (c.level !== 'STOP') continue;
      const by = broken.get(c.planQuote) ?? new Map<string, string>();
      by.set(c.decisionQuote, c.decisionEvidenceId);
      broken.set(c.planQuote, by);
    }
    for (const [planQuote, by] of broken) {
      if (!plan.includes(planQuote)) return null;
      const decisions = [...by].map(([quote, id]) => ({ id, quote }));
      const revised = onlyTheFigure(planQuote, decisions, plan, check);
      // A function, so that "$5,000" is not read as a replacement pattern.
      plan = plan.replaceAll(planQuote, () => revised ?? decisions.map((d) => d.quote).join(' '));
      swaps.push({ planQuote, decisions, ...(revised ? { revised } : {}) });
    }
    result = check(plan);
    if (result.verdict !== 'STOP') return { swaps, plan, verdict: result.verdict };
  }
  return null;
}
