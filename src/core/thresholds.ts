/**
 * Two approval rules with different floors: "at least $5,000" in a plan and
 * "at least $2,500" on record. Neither sentence denies the other, so no pair of
 * opposite claims shows the conflict. What shows it is an amount: at $2,500 the
 * decision asks for an approval that the plan would skip.
 *
 * Only statements of a rule are compared this way. "This $6,000 refund needs
 * approval" is about one refund and leaves nobody out.
 */
import { conditionGap, conditionHolds, parseCondition, type ConditionGap } from './conditions';
import { compareScope, environmentsDisjoint, subjectsCompatible } from './contradiction';
import { environmentWord } from './normalizer';
import type { Proposition } from './types';

/** The amount at which a plan and a decision part ways. */
export interface Witness {
  amount: number;
  unit?: string;
  decisionApplies: boolean;
  planApplies: boolean;
}

export const NEEDS_APPROVAL = 'requiresAdditionalApproval';
const FLOOR_VALUE = /^value:approval-(?:threshold|limit)$/;
/** One case, not a rule: "this refund", "the refund of $6,000". */
const ONE_CASE = /^(?:[-*+]\s+)?(?:this|that)\s/i;
export const isOneCase = (p: Proposition): boolean =>
  ONE_CASE.test(p.originalText) || parseCondition(p.condition)?.op === '=';

/** What a claim says needs approval, as a bound. `loose` when the words do not say whether the figure itself counts. */
interface Floor {
  condition: string;
  loose: boolean;
}

function floorOf(p: Proposition): Floor | null {
  if (p.predicate === NEEDS_APPROVAL && p.object === 'true') {
    const c = parseCondition(p.condition);
    return c && c.op !== '=' && !isOneCase(p) ? { condition: p.condition!, loose: false } : null;
  }
  // "The approval threshold is $5,000": an amount in dollars, or nothing to compare.
  if (FLOOR_VALUE.test(p.predicate) && /^\d+(?:\.\d+)?$/.test(p.object))
    return /[€£]|\b(?:eur|euros?|gbp|pounds?)\b/i.test(p.originalText)
      ? null
      : { condition: `amount >= ${p.object}`, loose: true };
  return null;
}

/** "The threshold is $5,000" as the rule it states, so both sides are verified as the same kind of claim. */
const asRule = (f: Floor) => ({ predicate: NEEDS_APPROVAL, object: 'true', condition: f.condition });

/** Which approval a sentence asks for. Different ones can stand side by side at different amounts. */
const approvalKind = (p: Proposition): string => {
  // "Only refunds over $5,000 need approval" leaves the rest without any approval at all.
  if (FLOOR_VALUE.test(p.predicate) || /^\W*only\b/i.test(p.originalText)) return 'any';
  const t = p.originalText.toLowerCase();
  const second = /\b(?:second|secondary|additional|further|extra|dual|two-person)\b/.test(t);
  const who =
    t.match(
      /\b(?:approvals?|sign-?offs?)\s+(?:from|by)\s+(?:the\s+|an?\s+)?([a-z@][\w@-]*(?:\s+[a-z][\w-]*)?)/,
    )?.[1] ??
    t.match(
      /\b(finance|controller|manager|legal|security|compliance|risk|cfo|ceo|cto|director|executive|board|lead|owner)\s+(?:approval|sign-?off)/,
    )?.[1] ??
    '';
  return `${second ? 'second' : ''}|${who.replace(/\s+(?:in|for|on|before|when|if|and)$/, '')}`;
};
const sameKind = (a: Proposition, b: Proposition): boolean => {
  const [x, y] = [approvalKind(a), approvalKind(b)];
  return x === 'any' || y === 'any' || x === y;
};

/** The words that only say "approval" and "threshold" are not part of what the floor is about. */
const subjectOf = (p: Proposition): string =>
  p.subject
    .replace(/\b(?:only|second|additional|approvals?|threshold|limit)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || p.subject;

/** "Production refunds" names its environment in the subject. Only the two names nobody uses for anything else. */
const scoped = (p: Proposition): Proposition => {
  if (p.environment) return p;
  const named = p.subject
    .split(' ')
    .filter((w) => /^(?:prod|production|staging)$/.test(w))
    .map(environmentWord);
  return new Set(named).size === 1 ? { ...p, environment: named[0]! } : p;
};

export interface FloorConflict {
  /** The two claims as compared, with the environment their subjects name. */
  plan: Proposition;
  decided: Proposition;
  gap: ConditionGap;
  witness: Witness;
  /** Whether both speak of the same approval, for the same thing. */
  certain: boolean;
  reason: string;
}

const money = (n: number, unit?: string) => {
  const digits = n.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return unit === 'eur'
    ? `€${digits}`
    : unit === 'gbp'
      ? `£${digits}`
      : unit
        ? `${digits} ${unit}`
        : `$${digits}`;
};

/** Whether a claim says from which amount something needs approval. Nothing else can be in a floor conflict. */
export const hasFloor = (p: Proposition): boolean => floorOf(p) !== null;

/** Where a plan's floor leaves out an amount the decision covers, or null. */
export function floorConflict(planned: Proposition, recorded: Proposition): FloorConflict | null {
  const [p, d] = [floorOf(planned), floorOf(recorded)];
  if (!p || !d) return null;
  const [plan, decided] = [scoped(planned), scoped(recorded)];
  // Two plain values are compared as values already.
  if (p.loose && d.loose) return null;
  if (environmentsDisjoint(plan, decided)) return null;
  const [ps, ds] = [subjectOf(plan), subjectOf(decided)];
  if (!subjectsCompatible(ps, ds)) return null;
  const gap = conditionGap(d.condition, p.condition);
  if (!gap) return null;
  // A loose floor leaves the figure itself open, so equal figures show nothing.
  if ((p.loose || d.loose) && gap.lo === gap.hi) return null;
  const scope = compareScope(ps, ds, plan.environment ?? null);
  if (scope === 'overlap' && ps !== ds && !sameKind(plan, decided)) return null;
  const certain = scope === 'same' && sameKind(plan, decided);
  const at = money(gap.witness, gap.unit);
  // Verified by the same steps as any other conflict, so the subjects must read the same there too.
  const about = certain ? { subject: ds } : {};
  return {
    plan: { ...plan, ...about, ...asRule(p) },
    decided: { ...decided, ...about, ...asRule(d) },
    gap,
    witness: {
      amount: gap.witness,
      ...(gap.unit ? { unit: gap.unit } : {}),
      decisionApplies: true,
      planApplies: false,
    },
    certain,
    reason: certain
      ? `at ${at} the decision requires the approval and the plan skips it`
      : `at ${at} the decision requires an approval; the plan may be about a different one`,
  };
}

/** Another sentence of the plan that asks for approval at the amount in question. */
export const coversAmount = (planned: Proposition, amount: number, recorded: Proposition): boolean => {
  const [p, decided] = [scoped(planned), scoped(recorded)];
  const f = floorOf(p);
  return (
    !!f &&
    !f.loose &&
    !environmentsDisjoint(p, decided) &&
    compareScope(subjectOf(p), subjectOf(decided), p.environment ?? null) === 'same' &&
    sameKind(p, decided) &&
    conditionHolds(f.condition, amount)
  );
};

/** The two state the same bound, or the plan is about one case the decision covers. */
export const sameBound = (plan: Proposition, decided: Proposition): boolean =>
  // A permission or an exemption used for less than it allows is still within it.
  plan.object === 'false' || isOneCase(plan) || plan.condition === decided.condition;
