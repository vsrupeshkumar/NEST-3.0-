/**
 * A way through a STOP: the plan with the decision's own words in place of each
 * sentence that breaks it, checked again before anyone is shown it.
 *
 * It is found by trying, not suggested by a model, so it can say what the
 * changed plan comes to. It never makes up new work: every word is the plan's
 * or the record's. Browser-safe.
 */
import { checkPlan, type PlanCheckInput, type PlanVerdict } from './planCheck';
import { resetPropositionIds } from './normalizer';

export interface WayThrough {
  swaps: Array<{ planQuote: string; decisions: Array<{ id: string; quote: string }> }>;
  /** The whole plan with the swaps made. */
  plan: string;
  /** What that plan comes to. Never STOP. */
  verdict: Exclude<PlanVerdict, 'STOP'>;
}

/** A sentence put right can bring out another conflict, so it is tried again a few times. */
const ROUNDS = 4;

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
      // A function, so that "$5,000" is not read as a replacement pattern.
      plan = plan.replaceAll(planQuote, () => decisions.map((d) => d.quote).join(' '));
      swaps.push({ planQuote, decisions });
    }
    result = check(plan);
    if (result.verdict !== 'STOP') return { swaps, plan, verdict: result.verdict };
  }
  return null;
}
