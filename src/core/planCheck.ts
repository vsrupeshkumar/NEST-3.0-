/**
 * Plan check: hold proposed work against what the team already decided,
 * before the work starts.
 *
 * A plan is any text that proposes work: a coding agent's plan, a pull
 * request description, a new issue, a design note. Its claims are paired
 * only with the claims on record (the issue, its linked issues, linked
 * Confluence pages, recorded experiment decisions) and every pair runs the
 * same verification pipeline as a full analysis, so a STOP carries the same
 * guarantees as a verified contradiction: both sides quoted word for word,
 * explicit, unhedged, in the same scope and environment, with no granted
 * exception.
 *
 * Verdicts, strongest first:
 *  - STOP     a recorded decision is verifiably contradicted.
 *  - REVIEW   a possible conflict, an exception without a grantor, a hedged
 *             claim, or a record that disagrees with itself on what the plan
 *             touches: a person must look.
 *  - CLEAR    at least one plan claim was compared with a decision on the
 *             same subject, and nothing conflicts.
 *  - UNCHECKED nothing could be compared: no decisions on record, nothing
 *             checkable in the plan, or no decision covers what it says.
 *
 * CLEAR is never the answer to "found nothing": with nothing to compare, the
 * verdict is UNCHECKED and says why (NO EVIDENCE → NO VERDICT).
 */
import type { DetectionType, EvidenceRecord, Proposition, Vocabulary } from './types';
import {
  compareActs,
  compareObjects,
  compareScope,
  generateCandidates,
  newVerificationMemo,
  subjectsCompatible,
  supersessionInfo,
  verifyCandidate,
  type HonoredException,
} from './contradiction';
import {
  EXCEPTION_REVOKED,
  HEDGE,
  extractException,
  normalizeAll,
  normalizeEvidence,
  splitSentences,
  UNSPECIFIED_SUBJECT,
} from './normalizer';
import { clash, disagree, isHistory, readFrames, restated, type Clash, type Frame } from './clauses';
import { conditionCovers, extractCondition, parseAmount } from './conditions';
import { coversAmount, floorConflict, hasFloor, sameBound, type Witness } from './thresholds';
import { digestPayload, sha256Hex } from './digest';
import { sanitizeUntrusted } from '../security/injection';
import { redactPii } from '../security/pii';

export type PlanVerdict = 'STOP' | 'REVIEW' | 'CLEAR' | 'UNCHECKED';
export type UncheckedReason = 'no_decisions' | 'no_claims' | 'no_overlap' | 'partly_read';

/** One plan claim held against one recorded claim. Quotes are verbatim. */
export interface PlanConflict {
  level: 'STOP' | 'REVIEW';
  type: DetectionType;
  /** The plan sentence, exactly as submitted (after sanitization). */
  planQuote: string;
  /** The recorded sentence, exactly as it appears in its source. */
  decisionQuote: string;
  decisionEvidenceId: string;
  decisionSource: { system: string; objectId: string };
  /** Why it is a conflict (STOP) or why it could not be verified (REVIEW). */
  reason: string;
  /** An amount at which the two rules give different answers, when there is one. */
  witness?: Witness;
}

export interface PlanAgreement {
  planQuote: string;
  decisionQuote: string;
  decisionEvidenceId: string;
}

export interface RecordDispute {
  /** Two recorded claims that verifiably disagree on a subject the plan touches. */
  quotes: [string, string];
  evidenceIds: [string, string];
}

export interface PlanCheckResult {
  verdict: PlanVerdict;
  /** Present only when the verdict is UNCHECKED. */
  uncheckedReason: UncheckedReason | null;
  summary: string;
  conflicts: PlanConflict[];
  /** Plan claims that state what a recorded decision states. */
  followed: PlanAgreement[];
  /** Plan claims no recorded decision speaks to: not checked, not cleared. */
  unchecked: string[];
  /** Plan sentences no claim could be read from. A plan with any is never CLEAR. */
  unread: string[];
  /** Granted, unexpired exceptions that explain an apparent conflict. */
  exceptions: HonoredException[];
  disputes: RecordDispute[];
  counts: { planClaims: number; recordedClaims: number; decisionSources: number };
  checkedAt: string;
}

export interface PlanCheckInput {
  tenantId: string;
  /** The proposed work, already sanitized into one evidence record. */
  plan: EvidenceRecord;
  /** What the team decided, permission-filtered upstream. */
  record: EvidenceRecord[];
  now?: Date;
  /** Claim vocabulary for both plan and record. Defaults to 'team'. */
  vocabulary?: Vocabulary;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Words that take back, narrow or work around the claim they sit beside. */
const LIMITER =
  /\b(?:but|only|unless|except|although|though|however|yet|rarely|seldom|hardly|barely|until|instead|anyway|regardless|afterwards)\b/i;
/** A heading that only names a part of a plan. Any other heading may be the plan itself, so it is read. */
const HEADING =
  /^(?:```[a-z]{0,10}|(?:#{1,6}\s+|\*\*)?(?:the\s+|my\s+)?(?:(?:implementation|migration|test|rollout)\s+)?(?:plan|steps?|context|overview|summary|goals?|background|approach|implementation|testing|tests?|notes?|risks?|rollout|verification|changes|files|scope|details)(?:\s+\d+)?:?(?:\*\*)?:?)$/i;
const APPROVER =
  /\b(?:approvals?|sign-?offs?|approved)\s+(?:from|by)\s+(?:the\s+|an?\s+|our\s+)?([^,.;:]+?)(?=[,.;:]|\s+(?:so|and|but|before|unless|if|when)\b|$)/i;
const approver = (p: Proposition) => p.originalText.match(APPROVER)?.[1]?.toLowerCase().trim() ?? null;
/** Words that change nothing about a claim. Everything else a plan adds is something nobody checked. */
const NEUTRAL = new Set(
  'a an the this that these those is are be do does our of by from currently now still also additional additionally'.split(
    ' ',
  ),
);
/** Different ways to write one word of a rule, so a plan may say "requires approval" for "must be approved". */
const SAME_WORD: ReadonlyArray<[RegExp, string]> = [
  [/^(?:must|need|needs|require|requires|required|mandatory)$/, 'must'],
  [/^approv(?:e|es|ed|al|als)$/, 'approve'],
  [/^(?:own|owns|owned|owner|belongs?)$/, 'own'],
  [/^(?:prohibited|forbidden|banned)$/, 'forbidden'],
  [/^(?:\$|usd|dollars?)$/, 'usd'],
  [/^(?:€|eur|euros?)$/, 'eur'],
  [/^(?:£|gbp|pounds?)$/, 'gbp'],
  [/^(?:%|percent)$/, 'percent'],
];
const stem = (w: string) =>
  w
    .replace(/our$/, 'or')
    .replace(/(?:ies|y)$/, 'i')
    .replace(/(?:ments?|ing|ed|es|s|e)$/, '');
/** Every word, figure and symbol of a sentence, in any script. */
const wordsOf = (s: string): string[] =>
  (
    s
      .toLowerCase()
      .replace(/[’']s\b/g, '')
      .replace(/n[’']t\b/g, ' not')
      .match(
        /\d[\d,.]*(?:e[-+]?\d+)?[kmb]?(?![\p{L}\p{N}])|[\p{L}\p{M}\p{N}]+|%|[^\s\p{P}\p{L}\p{N}^`+=~|]/gu,
      ) ?? []
  )
    .filter((w) => !NEUTRAL.has(w))
    .map((w) =>
      /^\d/.test(w) ? `#${parseAmount(w) ?? w}` : (SAME_WORD.find(([re]) => re.test(w))?.[1] ?? stem(w)),
    );
/** Ways to write a bound the engine compared as numbers: they add nothing to a sentence. */
const BOUND_WORDS =
  /\b(?:at\s+least|no\s+less\s+than|(?:at\s+)?or\s+(?:more|above|over|higher|up)|and\s+(?:above|up|over)|above|over|exceeding|greater\s+than|more\s+than|at\s+most|up\s+to|no\s+more\s+than|(?:at\s+)?or\s+(?:less|below|under|lower)|below|under|less\s+than)\b/gi;
/** The sentence without the bound the engine compared itself; every other figure still counts. */
const withoutBound = (p: Proposition): string => {
  if (!p.condition) return p.originalText;
  const phrase = extractCondition(p.originalText)?.phrase;
  if (!phrase) return p.originalText;
  const currency = phrase.match(/[$€£]|\b(?:usd|eur|gbp|dollars|euros|pounds)\b/i)?.[0] ?? '';
  return p.originalText.replace(phrase, ` ${currency} `).replace(BOUND_WORDS, ' ');
};
/**
 * Whether the plan sentence says anything the decision does not, or says a word
 * of it more often. The engine compared one claim in it, so whatever goes beyond
 * that claim is unchecked, whatever words it is put in.
 */
const addsWords = (plan: string, decision: string): boolean => {
  const left = new Map<string, number>();
  for (const w of wordsOf(decision)) left.set(w, (left.get(w) ?? 0) + 1);
  return wordsOf(plan).some((w) => {
    const n = left.get(w) ?? 0;
    left.set(w, n - 1);
    return n < 1;
  });
};
/** The rest of a decision that goes on to name another approver: "and the security team". */
const moreApprovers = (d: Proposition): string => {
  const m = APPROVER.exec(d.originalText);
  const rest = m ? d.originalText.slice(m.index + m[0].length) : '';
  return /^\s*(?:,|&|and\b|plus\b|as well as\b)/i.test(rest) ? rest : '';
};
/** The plan sentence says nothing beyond the decision that would need its own check. */
const restates = (p: Proposition, d: Proposition) => {
  const [a, b] = [approver(p), approver(d)];
  return (
    !p.partial &&
    !addsWords(withoutBound(p), withoutBound(d)) &&
    (!LIMITER.test(p.originalText) || LIMITER.test(d.originalText)) &&
    (!a || !b || (a === b && !addsWords(moreApprovers(d), p.originalText)))
  );
};

const named = (p: Proposition) => p.subject !== UNSPECIFIED_SUBJECT;

function summaryFor(
  verdict: PlanVerdict,
  reason: UncheckedReason | null,
  r: Pick<PlanCheckResult, 'conflicts' | 'followed' | 'disputes' | 'unread' | 'unchecked'> & {
    decisions: number;
  },
): string {
  switch (verdict) {
    case 'STOP': {
      const n = r.conflicts.filter((c) => c.level === 'STOP').length;
      return `Stop: this plan contradicts ${plural(n, 'recorded decision')}. Both sides are quoted below.`;
    }
    case 'REVIEW': {
      const n = r.conflicts.length;
      if (n === 0)
        return `Review: the record disagrees with itself on what this plan touches (${plural(r.disputes.length, 'dispute')}). Settle it before building on it.`;
      const disputed = r.disputes.length > 0 ? ' The record also disagrees with itself here.' : '';
      return `Review: ${plural(n, 'possible conflict')} with the record ${n === 1 ? 'needs' : 'need'} a person to decide.${disputed}`;
    }
    case 'CLEAR':
      return `Clear: ${plural(r.followed.length, 'claim')} checked against ${plural(r.decisions, 'recorded source')}; nothing conflicts.`;
    case 'UNCHECKED':
      return reason === 'no_decisions'
        ? 'Not checked: the engine found no rule, owner, value or approval it can read in the decisions it was given.'
        : reason === 'no_claims'
          ? 'Not checked: the plan states nothing checkable (a rule, an owner, a value or an approval).'
          : reason === 'partly_read'
            ? `Not checked: ${plural(r.unread.length + r.unchecked.length, 'plan sentence')} could not be read or checked, so part of this plan was not checked. That is not a pass.`
            : 'Not checked: no recorded decision covers everything this plan says. That is not a pass.';
  }
}

/** "Set the approval threshold for refunds to $5,000" states a threshold as surely as "is $5,000" does. */
const SETS_THRESHOLD =
  /\b(?:set|raise|lower|change|keep|move|bump|reduce|increase)\s+(?:the\s+)?(?:second[- ]|additional\s+)?(approval\s+(?:threshold|limit))\s+(?:for|of|on)\s+([^;:,]+?)\s+(?:to|at)\s+([$€£]?\s?\d[\d,.]*(?:\s?(?:k|m)\b)?)/i;
const asStatement = (sentence: string): string | null => {
  const m = SETS_THRESHOLD.exec(sentence);
  return m && `The ${m[1]} for ${m[2]} is ${m[3]!.replace(/[.,]+$/, '')}.`;
};

const supersededRecord = (e: EvidenceRecord): boolean => {
  const s = supersessionInfo(e.extractedText);
  return s.selfSuperseded || s.ambiguous;
};
const CONDITIONAL = /^(?:once|when|if|unless|until|as\s+soon\s+as|provided)\b/i;
/** A clause frame as the verification steps expect a claim, so every guard applies to it too. */
const asClaim = (f: Frame, e: EvidenceRecord, n: number): Proposition => {
  const exception = extractException(f.sentence);
  return {
    id: `clause_${e.id}_${f.start}_${n}`,
    subject: 'clause',
    predicate: `clause:${f.kind}`,
    object: 'stated',
    originalText: f.sentence,
    condition: null,
    evidenceId: e.id,
    sourceSystem: e.sourceSystem,
    sourceObjectId: e.sourceObjectId,
    inferred: false,
    ...(HEDGE.test(f.sentence) ? { hedged: true } : {}),
    ...(CONDITIONAL.test(f.sentence) ? { conditional: true } : {}),
    ...(exception ? { exception } : {}),
  };
};

/** Check one plan against the record. Deterministic: same input, same result. */
export function checkPlan(input: PlanCheckInput): PlanCheckResult {
  const now = input.now ?? new Date();
  const record = input.record.filter((e) => e.id !== input.plan.id);
  const vocabulary = input.vocabulary ?? 'team';
  const clauses = vocabulary === 'team';
  const planClaims = normalizeEvidence(input.plan, vocabulary).filter(
    // What the old rule said is not what the plan proposes.
    (p) => !clauses || !isHistory(p.originalText),
  );
  if (clauses)
    for (const s of splitSentences(input.plan.extractedText)) {
      const stated = asStatement(s);
      if (!stated || isHistory(s) || planClaims.some((p) => p.originalText === s)) continue;
      for (const p of normalizeEvidence({ ...input.plan, extractedText: stated }))
        planClaims.push({ ...p, originalText: s, ...(HEDGE.test(s) ? { hedged: true } : {}) });
    }
  const recorded = normalizeAll(record, vocabulary);
  const decisionSources = new Set(recorded.map((p) => p.evidenceId)).size;
  const counts = { planClaims: planClaims.length, recordedClaims: recorded.length, decisionSources };

  const claimed = new Set(planClaims.map((p) => p.originalText));
  const unread = splitSentences(input.plan.extractedText).filter((s) => !claimed.has(s) && !HEADING.test(s));
  const base = {
    conflicts: [] as PlanConflict[],
    followed: [] as PlanAgreement[],
    unchecked: [] as string[],
    unread,
    exceptions: [] as HonoredException[],
    disputes: [] as RecordDispute[],
    counts,
    checkedAt: now.toISOString(),
  };
  const unchecked = (reason: UncheckedReason, extra: Partial<typeof base> = {}): PlanCheckResult => {
    const out = { ...base, ...extra };
    return {
      ...out,
      verdict: 'UNCHECKED',
      uncheckedReason: reason,
      summary: summaryFor('UNCHECKED', reason, { ...out, decisions: decisionSources }),
    };
  };

  const planFrames = clauses ? readFrames(input.plan.extractedText, 'plan') : [];
  const ruled = clauses
    ? record.flatMap((e) => readFrames(e.extractedText, 'rule').map((frame) => ({ frame, e })))
    : [];
  if (recorded.length === 0 && ruled.length === 0)
    return unchecked('no_decisions', { unchecked: planClaims.map((p) => p.originalText) });
  if (planClaims.length === 0 && planFrames.length === 0) return unchecked('no_claims');

  const evidenceById = new Map([input.plan, ...record].map((e) => [e.id, e]));
  const isPlan = (p: Proposition) => p.evidenceId === input.plan.id;
  const memo = newVerificationMemo();

  const conflicts: PlanConflict[] = [];
  const exceptions: HonoredException[] = [];
  const disputes: RecordDispute[] = [];
  const touched = new Set<string>(); // plan proposition ids paired with the record
  const seen = new Set<string>();
  // Plan claims a restricted decision may oppose. It cannot be quoted, but nothing it opposes is clear.
  const opposed = new Set<string>();

  const candidates = generateCandidates([...planClaims, ...recorded]);
  const cross = candidates.filter((c) => isPlan(c.a) !== isPlan(c.b));
  // Rules with different floors never deny each other, so they are paired apart.
  const withFloor = recorded.filter(hasFloor);
  const floors = planClaims.flatMap((plan) =>
    withFloor.flatMap((decided) => {
      const f = floorConflict(plan, decided);
      // Another sentence of the plan may ask for the approval this one leaves out.
      // Unless this one sets the threshold itself: then it is what gets built, whatever the other says.
      const sets = plan.predicate.startsWith('value:');
      return f && (sets || !planClaims.some((q) => q !== plan && coversAmount(q, f.witness.amount, decided)))
        ? [{ plan, decided, f }]
        : [];
    }),
  );
  const pairedWithPlan = new Set([
    ...cross.map((c) => (isPlan(c.a) ? c.b.id : c.a.id)),
    ...floors.map((x) => x.decided.id),
  ]);

  // Pass 1: the record contradicting itself. It only matters where the plan
  // builds on it, and a plan is never stopped on a decision the record disputes.
  const disputed = new Map<string, string>(); // proposition id → the other side's quote
  const bearsOnPlan = new Map<string, boolean>();
  const bears = (d: Proposition): boolean => {
    let known = bearsOnPlan.get(d.id);
    if (known === undefined) {
      known =
        pairedWithPlan.has(d.id) ||
        (named(d) && planClaims.some((p) => named(p) && subjectsCompatible(p.subject, d.subject)));
      bearsOnPlan.set(d.id, known);
    }
    return known;
  };
  const within: Array<{ a: Proposition; b: Proposition }> = [
    ...candidates.filter((c) => !isPlan(c.a) && !isPlan(c.b)),
    ...withFloor.flatMap((a, i) =>
      withFloor
        .slice(i + 1)
        .filter((b) => (bears(a) || bears(b)) && (floorConflict(a, b) ?? floorConflict(b, a))?.certain)
        .map((b) => ({ a, b })),
    ),
  ];
  for (const c of within) {
    if (!bears(c.a) && !bears(c.b)) continue;
    const v = verifyCandidate(c.a, c.b, evidenceById, now, memo);
    if (v.status !== 'VERIFIED_CONTRADICTION') continue;
    disputes.push({
      quotes: [c.a.originalText, c.b.originalText],
      evidenceIds: [c.a.evidenceId, c.b.evidenceId],
    });
    disputed.set(c.a.id, c.b.originalText);
    disputed.set(c.b.id, c.a.originalText);
  }

  // Pass 2: the plan against the record.
  for (const c of cross) {
    const [plan, decided] = isPlan(c.a) ? [c.a, c.b] : [c.b, c.a];
    touched.add(plan.id);
    const v = verifyCandidate(plan, decided, evidenceById, now, memo);
    if (v.exception && !seen.has(`x|${v.exception.evidenceId}|${v.exception.rule.evidenceId}`)) {
      seen.add(`x|${v.exception.evidenceId}|${v.exception.rule.evidenceId}`);
      exceptions.push(v.exception);
    }
    if (v.status === 'ACCESS_RESTRICTED') opposed.add(plan.id);
    if (v.status !== 'VERIFIED_CONTRADICTION' && v.status !== 'POTENTIAL_CONTRADICTION') continue;
    const key = `${plan.id}|${decided.evidenceId}|${decided.originalText}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const failed = v.steps.find((s) => !s.passed);
    const passed = [...v.steps].reverse().find((s) => s.passed);
    const contested = disputed.get(decided.id);
    const verified = v.status === 'VERIFIED_CONTRADICTION' && contested === undefined;
    conflicts.push({
      level: verified ? 'STOP' : 'REVIEW',
      type: v.reclassifiedAs ?? c.type,
      planQuote: plan.originalText,
      decisionQuote: decided.originalText,
      decisionEvidenceId: decided.evidenceId,
      decisionSource: { system: decided.sourceSystem, objectId: decided.sourceObjectId },
      reason:
        contested !== undefined
          ? `the record itself disputes this decision (“${contested}”); settle it before stopping work on it`
          : ((verified ? passed?.detail : failed?.detail) ?? v.status),
    });
  }

  for (const { plan, decided, f } of floors) {
    touched.add(plan.id);
    const v = verifyCandidate(f.plan, f.decided, evidenceById, now, memo);
    if (v.exception && !seen.has(`x|${v.exception.evidenceId}|${v.exception.rule.evidenceId}`)) {
      seen.add(`x|${v.exception.evidenceId}|${v.exception.rule.evidenceId}`);
      exceptions.push(v.exception);
    }
    if (v.status === 'ACCESS_RESTRICTED') opposed.add(plan.id);
    if (v.status !== 'VERIFIED_CONTRADICTION' && v.status !== 'POTENTIAL_CONTRADICTION') continue;
    const key = `${plan.id}|${decided.evidenceId}|${decided.originalText}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const contested = disputed.get(decided.id);
    const verified = v.status === 'VERIFIED_CONTRADICTION' && f.certain && contested === undefined;
    conflicts.push({
      level: verified ? 'STOP' : 'REVIEW',
      type: 'incompatible_requirements',
      planQuote: plan.originalText,
      decisionQuote: decided.originalText,
      decisionEvidenceId: decided.evidenceId,
      decisionSource: { system: decided.sourceSystem, objectId: decided.sourceObjectId },
      reason:
        contested !== undefined
          ? `the record itself disputes this decision (“${contested}”); settle it before stopping work on it`
          : v.status === 'VERIFIED_CONTRADICTION'
            ? f.reason
            : (v.steps.find((s) => !s.passed)?.detail ?? f.reason),
      witness: f.witness,
    });
  }

  // Pass 3: clauses no claim pattern reads, held against what each decision says in words.
  const read = new Set<string>(); // plan sentences a clause accounts for in full
  const readable = (e: EvidenceRecord) => e.verification !== 'access-restricted' && e.staleness !== 'stale';
  const contestedBy = new Map<Frame, string>();
  ruled.forEach((x, i) => {
    for (const y of ruled.slice(i + 1)) {
      if (x.e === y.e || !readable(x.e) || !readable(y.e)) continue;
      if (!disagree(x.frame, y.frame)) continue;
      const touches = (f: Frame) => planFrames.some((p) => clash(f, p) || restated(f, p));
      if (!touches(x.frame) && !touches(y.frame)) continue;
      const v = verifyCandidate(asClaim(x.frame, x.e, i), asClaim(y.frame, y.e, i), evidenceById, now, memo);
      if (v.status !== 'VERIFIED_CONTRADICTION') continue;
      contestedBy.set(x.frame, y.frame.sentence);
      contestedBy.set(y.frame, x.frame.sentence);
      const pair = [x.e.id, y.e.id].sort().join('|');
      if (!disputes.some((d) => [...d.evidenceIds].sort().join('|') === pair))
        disputes.push({ quotes: [x.frame.sentence, y.frame.sentence], evidenceIds: [x.e.id, y.e.id] });
    }
  });
  planFrames.forEach((p, i) => {
    for (const { frame: d, e } of ruled) {
      const c: Clash | null = clash(d, p);
      if (!c || conflicts.some((x) => x.planQuote === p.sentence && x.decisionEvidenceId === e.id)) continue;
      const plan = asClaim(p, input.plan, i);
      const decided = asClaim(d, e, i);
      const v = verifyCandidate(plan, decided, evidenceById, now, memo);
      if (v.exception) {
        if (p.whole) read.add(p.sentence);
        const key = `x|${v.exception.evidenceId}|${v.exception.rule.evidenceId}`;
        if (!seen.has(key)) exceptions.push(v.exception);
        seen.add(key);
      }
      if (v.status === 'ACCESS_RESTRICTED')
        for (const q of planClaims) if (q.originalText === p.sentence) opposed.add(q.id);
      if (v.status !== 'VERIFIED_CONTRADICTION' && v.status !== 'POTENTIAL_CONTRADICTION') continue;
      const contested = contestedBy.get(d);
      const verified = v.status === 'VERIFIED_CONTRADICTION' && c.level === 'STOP' && contested === undefined;
      conflicts.push({
        level: verified ? 'STOP' : 'REVIEW',
        type: v.reclassifiedAs ?? 'direct_semantic_contradiction',
        planQuote: p.sentence,
        decisionQuote: d.sentence,
        decisionEvidenceId: e.id,
        decisionSource: { system: e.sourceSystem, objectId: e.sourceObjectId },
        reason:
          contested !== undefined
            ? `the record itself disputes this decision (“${contested}”); settle it before stopping work on it`
            : v.status === 'VERIFIED_CONTRADICTION'
              ? c.reason
              : (v.steps.find((s) => !s.passed)?.detail ?? c.reason),
      });
    }
  });

  // Agreement: the plan states what a decision states, about a named subject,
  // inside the decision's range. A claim the record stops is never "followed".
  const stopped = new Set(conflicts.filter((c) => c.level === 'STOP').map((c) => c.planQuote));
  const followed: PlanAgreement[] = [];
  for (const p of planClaims) {
    if (!named(p) || p.hedged || stopped.has(p.originalText)) continue;
    const match = recorded.find(
      (d) =>
        named(d) &&
        !d.hedged &&
        d.predicate === p.predicate &&
        compareObjects(d, p) === 'same' &&
        (d.environment ?? null) === (p.environment ?? null) &&
        conditionCovers(d.condition, p.condition) &&
        sameBound(p, d) &&
        compareScope(p.subject, d.subject, p.environment ?? null) === 'same' &&
        (p.predicate !== 'forbidden' || compareActs(p, d) === 'same') &&
        !p.conditional &&
        restates(p, d),
    );
    if (match) {
      touched.add(p.id);
      followed.push({
        planQuote: p.originalText,
        decisionQuote: match.originalText,
        decisionEvidenceId: match.evidenceId,
      });
    }
  }

  const against = new Set(conflicts.map((c) => c.planQuote));
  for (const p of planFrames) {
    if (against.has(p.sentence) || followed.some((f) => f.planQuote === p.sentence)) continue;
    if (HEDGE.test(p.sentence) || CONDITIONAL.test(p.sentence) || extractException(p.sentence)) continue;
    const match = ruled.find(
      ({ frame: d, e }) =>
        readable(e) &&
        !HEDGE.test(d.sentence) &&
        !EXCEPTION_REVOKED.test(d.sentence) &&
        !supersededRecord(e) &&
        restated(d, p),
    );
    if (!match) continue;
    read.add(p.sentence);
    for (const q of planClaims) if (q.originalText === p.sentence) touched.add(q.id);
    followed.push({
      planQuote: p.sentence,
      decisionQuote: match.frame.sentence,
      decisionEvidenceId: match.e.id,
    });
  }
  const unreadNow = unread.filter((s) => !read.has(s));

  const uncheckedClaims = planClaims
    .filter((p) => !touched.has(p.id) || opposed.has(p.id))
    .map((p) => p.originalText);
  const stop = conflicts.some((c) => c.level === 'STOP');
  // Strongest first, so the first conflict an agent reads is the one that matters.
  conflicts.sort((a, b) => (a.level === b.level ? 0 : a.level === 'STOP' ? -1 : 1));

  const verdict: PlanVerdict = stop
    ? 'STOP'
    : conflicts.length > 0 || disputes.length > 0
      ? 'REVIEW'
      : (followed.length > 0 || exceptions.length > 0) &&
          unreadNow.length === 0 &&
          uncheckedClaims.length === 0
        ? 'CLEAR'
        : 'UNCHECKED';
  const reason: UncheckedReason | null =
    verdict !== 'UNCHECKED'
      ? null
      : followed.length > 0 || exceptions.length > 0
        ? 'partly_read'
        : planClaims.length === 0
          ? 'no_claims'
          : 'no_overlap';
  const result = {
    ...base,
    conflicts,
    followed,
    unchecked: uncheckedClaims,
    unread: unreadNow,
    exceptions,
    disputes,
  };
  return {
    ...result,
    verdict,
    uncheckedReason: reason,
    summary: summaryFor(verdict, reason, { ...result, decisions: decisionSources }),
  };
}

/**
 * A short, stable receipt for a check: the same plan against the same record
 * (by content digest) with the same verdict always yields the same receipt,
 * so an agent can cite which check it relied on.
 */
export async function planCheckReceipt(
  plan: EvidenceRecord,
  record: EvidenceRecord[],
  result: Pick<PlanCheckResult, 'verdict' | 'conflicts'>,
): Promise<string> {
  const digest = await digestPayload({
    plan: plan.contentDigest,
    record: record.map((e) => e.contentDigest).sort(),
    verdict: result.verdict,
    conflicts: result.conflicts.map((c) => [c.level, c.decisionEvidenceId, c.planQuote, c.decisionQuote]),
  });
  return `pc_${digest.slice(0, 16)}`;
}

/**
 * The plan becomes evidence like any other untrusted text: injection
 * patterns neutralized and flagged, personal data pseudonymized, digested.
 * Shared by the Forge service and the browser sandbox.
 */
export async function buildPlanEvidence(tenantId: string, userId: string, text: string, observedAt: string) {
  const { safeText, flags } = sanitizeUntrusted(text, 'submitted plan');
  const pii = redactPii(safeText, tenantId);
  const evidence = await planEvidenceFrom(tenantId, userId, pii.text, observedAt);
  return { evidence, injectionFlags: flags, piiRedacted: pii.counts };
}

/** Evidence for a plan whose text is already safe: one read back from a case file, never a raw submission. */
export async function planEvidenceFrom(
  tenantId: string,
  userId: string,
  safeText: string,
  observedAt: string,
): Promise<EvidenceRecord> {
  return {
    id: 'ev_plan',
    tenantId,
    sourceSystem: 'manual',
    sourceObjectId: 'plan',
    canonicalUrl: null,
    extractedText: safeText,
    sourceVersion: observedAt,
    observedAt,
    sourceUpdatedAt: observedAt,
    contentDigest: await sha256Hex(`plan:${safeText}`),
    accessContext: { userId, retrievedVia: 'manual' },
    extractionMethod: 'manual_entry',
    verification: 'unverified',
    staleness: 'current',
  };
}
