/**
 * Layers C+D — contradiction detection and verification.
 *
 * Candidates are generated from normalized propositions, then every candidate
 * passes the verification pipeline. Verification can only *downgrade* or
 * confirm with evidence — an explanation (AI or otherwise) can never upgrade
 * an uncertain result into a verified one.
 */
import type {
  ContradictionStatus,
  DetectionType,
  EvidenceRecord,
  Finding,
  Proposition,
  SeverityAssessment,
} from './types';
import { assessSeverity } from './severity';
import { baseUnit, conditionsOverlap, parseAmount } from './conditions';
import { compareQuantities, type QuantityComparison } from './quantity';
import { environmentWord, EXCEPTION_REVOKED, UNSPECIFIED_SUBJECT } from './normalizer';

export interface AnalysisFailure {
  reason: string;
  integration: string;
}

/** A legitimate exception the analysis honoured instead of reporting a conflict. */
export interface HonoredException {
  statement: string;
  evidenceId: string;
  grantor: string;
  expiresAt: string | null;
  /** The rule it is an exception to. */
  rule: { statement: string; evidenceId: string };
}

export interface AnalysisResult {
  status: ContradictionStatus;
  findings: Finding[];
  /** Present when the analysis itself failed (e.g. an integration was unavailable). */
  failure: AnalysisFailure | null;
  evaluatedAt: string;
  /** Granted, unexpired exceptions that explain an apparent conflict (0.10.0). */
  exceptions?: HonoredException[];
}

export interface AnalysisInput {
  tenantId: string;
  /** Evidence the analysis is permitted to use (already permission-filtered upstream). */
  evidence: EvidenceRecord[];
  propositions: Proposition[];
  /** Jira keys already linked as affected work, for impact sizing. */
  affectedWork: Array<{ type: 'jira_issue'; key: string }>;
  now?: Date;
}

/**
 * Finding ids are derived from what the finding IS (tenant, affected work,
 * detection type, the two cited evidence ids), not from a process counter.
 * A counter restarts in every fresh Forge runtime, so findings from different
 * issues collided on `finding:{tenant}:{id}` and overwrote each other.
 * Derived ids are unique across issues and stable across re-analysis.
 */
function fnv1a(input: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
export function findingIdFor(parts: {
  tenantId: string;
  affectedKeys: string[];
  type: string;
  evidenceIds: string[];
}): string {
  return findingIdFromKey(
    [
      parts.tenantId,
      [...parts.affectedKeys].sort().join(','),
      parts.type,
      [...parts.evidenceIds].sort().join(','),
    ].join('|'),
  );
}

function findingIdFromKey(key: string): string {
  const a = fnv1a(key, 0x811c9dc5).toString(36).padStart(7, '0');
  const b = fnv1a(key, 0x01234567).toString(36).padStart(7, '0');
  return `finding_${a}${b}`;
}
/** Kept for callers that reset state between runs; ids no longer depend on it. */
export function resetFindingIds(): void {}

// ---------------------------------------------------------------------------
// Verification pipeline (Layer D)
// ---------------------------------------------------------------------------

export interface VerificationStep {
  step: string;
  passed: boolean;
  detail: string;
}

export interface CandidateVerification {
  status: ContradictionStatus;
  steps: VerificationStep[];
  /**
   * Set when verification establishes a more specific detection type than
   * candidate generation could — e.g. one side relies on a decision the
   * other side explicitly supersedes.
   */
  reclassifiedAs?: DetectionType;
  /** Set when the pair is explained by a granted, unexpired exception (status CONSISTENT). */
  exception?: HonoredException;
}

/**
 * Exception gate (0.10.0). A claim that presents itself as an exception to
 * the other side's rule is honoured only with a named grantor and before its
 * expiry. Anything less — no grantor, expired, both sides claiming an
 * exception, or the other side saying it was revoked — is a potential
 * conflict for the decision owner, never silently excused and never verified.
 */
function exceptionGate(
  a: Proposition,
  b: Proposition,
  evA: EvidenceRecord,
  evB: EvidenceRecord,
  now: Date,
): {
  step: VerificationStep;
  status: 'CONSISTENT' | 'POTENTIAL_CONTRADICTION';
  honored?: HonoredException;
} | null {
  if (!a.exception && !b.exception) return null;
  const potential = (detail: string) => ({
    step: { step: 'exception_check', passed: false, detail },
    status: 'POTENTIAL_CONTRADICTION' as const,
  });
  if (a.exception && b.exception)
    return potential('both sides claim an exception; the decision owner must rule');
  const [ex, rule, ruleEv] = a.exception ? [a, b, evB] : [b, a, evA];
  const meta = ex.exception!;
  if (EXCEPTION_REVOKED.test(ruleEv.extractedText))
    return potential(`the other side says the exception was revoked (${rule.evidenceId})`);
  if (!meta.grantor)
    return potential('exception claimed without a named grantor; the decision owner must confirm it');
  const today = now.toISOString().slice(0, 10);
  if (meta.expiresAt && meta.expiresAt < today)
    return potential(
      `exception granted by ${meta.grantor} expired on ${meta.expiresAt}; the work still relies on it`,
    );
  return {
    step: {
      step: 'exception_check',
      passed: true,
      detail: `legitimate exception granted by ${meta.grantor}${meta.expiresAt ? ` until ${meta.expiresAt}` : ''}`,
    },
    status: 'CONSISTENT',
    honored: {
      statement: ex.originalText,
      evidenceId: ex.evidenceId,
      grantor: meta.grantor,
      expiresAt: meta.expiresAt,
      rule: { statement: rule.originalText, evidenceId: rule.evidenceId },
    },
  };
}

/** Both claims name an environment, and not the same one ("staging" vs "production"). */
export function environmentsDisjoint(
  a: Pick<Proposition, 'environment'>,
  b: Pick<Proposition, 'environment'>,
) {
  return !!a.environment && !!b.environment && a.environment !== b.environment;
}

/**
 * Per-record text work (supersession parsing, folded text) depends only on
 * the record, not the pair. analyze() shares one memo across all candidate
 * pairs so it is done once per record instead of once per pair.
 */
export interface VerificationMemo {
  supersession: Map<EvidenceRecord, SupersessionInfo>;
  folded: Map<EvidenceRecord, string>;
}

export function newVerificationMemo(): VerificationMemo {
  return { supersession: new Map(), folded: new Map() };
}

function memoSupersession(ev: EvidenceRecord, memo?: VerificationMemo): SupersessionInfo {
  if (!memo) return supersessionInfo(ev.extractedText);
  let info = memo.supersession.get(ev);
  if (!info) memo.supersession.set(ev, (info = supersessionInfo(ev.extractedText)));
  return info;
}

function memoMentions(ev: EvidenceRecord, ref: string, memo?: VerificationMemo): boolean {
  if (!memo) return mentions(ev.extractedText, ref);
  let folded = memo.folded.get(ev);
  if (folded === undefined) memo.folded.set(ev, (folded = foldText(ev.extractedText)));
  return folded.includes(ref);
}

/** Run the full verification pipeline for a candidate pair of propositions. */
export function verifyCandidate(
  a: Proposition,
  b: Proposition,
  evidenceById: Map<string, EvidenceRecord>,
  now: Date = new Date(),
  memo?: VerificationMemo,
): CandidateVerification {
  const steps: VerificationStep[] = [];
  const evA = evidenceById.get(a.evidenceId);
  const evB = evidenceById.get(b.evidenceId);

  if (!evA || !evB) {
    steps.push({
      step: 'source_availability',
      passed: false,
      detail: 'one or both evidence records unavailable',
    });
    return { status: 'INSUFFICIENT_EVIDENCE', steps };
  }
  steps.push({ step: 'source_availability', passed: true, detail: 'both evidence records available' });

  if (evA.verification === 'access-restricted' || evB.verification === 'access-restricted') {
    steps.push({ step: 'permission_check', passed: false, detail: 'evidence marked access-restricted' });
    return { status: 'ACCESS_RESTRICTED', steps };
  }
  steps.push({ step: 'permission_check', passed: true, detail: 'evidence within caller permissions' });

  if (evA.staleness === 'stale' || evB.staleness === 'stale') {
    steps.push({ step: 'temporal_validity', passed: false, detail: 'stale evidence requires re-evaluation' });
    return { status: 'STALE_EVIDENCE', steps };
  }
  steps.push({ step: 'temporal_validity', passed: true, detail: 'evidence is current' });

  // Supersession is directional. A record that is ITSELF superseded cannot
  // verify anything (the conflict may just be an out-of-date reference). A
  // record that supersedes an earlier decision is the current authority —
  // and if the other side still relies on that earlier decision, that is a
  // decision-supersession conflict with evidence on both sides.
  const supA = memoSupersession(evA, memo);
  const supB = memoSupersession(evB, memo);
  if (supA.selfSuperseded || supB.selfSuperseded || supA.ambiguous || supB.ambiguous) {
    steps.push({
      step: 'supersession_check',
      passed: false,
      detail:
        supA.selfSuperseded || supB.selfSuperseded
          ? 'one side is itself marked superseded; conflict may be temporal'
          : 'decision superseded; conflict may be temporal',
    });
    return { status: 'POTENTIAL_CONTRADICTION', steps };
  }
  const reliesOnSuperseded =
    supA.supersedes.find((ref) => memoMentions(evB, ref, memo)) ??
    supB.supersedes.find((ref) => memoMentions(evA, ref, memo)) ??
    null;
  steps.push({
    step: 'supersession_check',
    passed: true,
    detail: reliesOnSuperseded
      ? `one side relies on "${reliesOnSuperseded}", which the other side explicitly supersedes`
      : 'no side is superseded',
  });

  // Exceptions: a granted, unexpired exception explains the disagreement
  // (CONSISTENT, reported as honoured); anything weaker stays potential.
  const exception = exceptionGate(a, b, evA, evB, now);
  if (exception) {
    steps.push(exception.step);
    return exception.honored
      ? { status: 'CONSISTENT', steps, exception: exception.honored }
      : { status: exception.status, steps };
  }

  // Claim compatibility: both propositions must make genuinely opposing
  // claims about the same subject. If either is inferred, hedged ("I think…")
  // or low-context we can only report a potential contradiction.
  const hedged = !!a.hedged || !!b.hedged;
  const bothExplicit = !a.inferred && !b.inferred && !hedged;
  if (!bothExplicit) {
    steps.push({
      step: 'claim_compatibility',
      passed: false,
      detail: hedged
        ? 'at least one side is hedged ("I think…", "probably…"), not a firm claim'
        : 'at least one side inferred, not explicit',
    });
    return { status: 'POTENTIAL_CONTRADICTION', steps };
  }
  steps.push({ step: 'claim_compatibility', passed: true, detail: 'both claims explicit' });

  // Environment scope: disjoint environments never reach verification
  // (candidate generation drops them); a claim scoped to one environment
  // against an unscoped rule is a narrower claim, not the same one.
  if ((a.environment ?? null) !== (b.environment ?? null)) {
    steps.push({
      step: 'subject_scope',
      passed: false,
      detail: `claims differ in environment scope (${a.environment ?? 'unspecified'} vs ${b.environment ?? 'unspecified'})`,
    });
    return { status: 'POTENTIAL_CONTRADICTION', steps };
  }

  // Subject scope: "high-value transfers need approval" and "transfers do
  // not" overlap but are not the same claim — the engine cannot know this
  // transfer is high-value. Only identical scopes can verify.
  const scope = compareScope(a.subject, b.subject, a.environment ?? null);
  if (scope !== 'same') {
    steps.push({
      step: 'subject_scope',
      passed: false,
      detail:
        scope === 'unspecified'
          ? 'one claim does not name its subject'
          : `claims overlap but differ in scope ("${a.subject}" vs "${b.subject}")`,
    });
    return { status: 'POTENTIAL_CONTRADICTION', steps };
  }
  steps.push({ step: 'subject_scope', passed: true, detail: `same subject "${a.subject}"` });

  if (a.conditional || b.conditional) {
    steps.push({
      step: 'subject_scope',
      passed: false,
      detail: 'one claim only holds once something else is true',
    });
    return { status: 'POTENTIAL_CONTRADICTION', steps };
  }
  if (a.predicate === 'forbidden' && compareActs(a, b) !== 'same') {
    steps.push({
      step: 'subject_scope',
      passed: false,
      detail: 'the rule and the claim may not be about the same act or time',
    });
    return { status: 'POTENTIAL_CONTRADICTION', steps };
  }
  if (
    (a.predicate === 'owner' || a.predicate.startsWith('value:')) &&
    compareObjects(a, b) === 'incomparable'
  ) {
    steps.push({
      step: 'subject_scope',
      passed: false,
      detail: `the two values could not be compared ("${a.object}" vs "${b.object}")`,
    });
    return { status: 'POTENTIAL_CONTRADICTION', steps };
  }

  // Conditions: disjoint numeric ranges never reach verification (candidate
  // generation drops them); an unparseable condition cannot be verified.
  if (conditionsOverlap(a.condition, b.condition) === 'unknown') {
    steps.push({
      step: 'condition_compatibility',
      passed: false,
      detail: 'conditions could not be compared',
    });
    return { status: 'POTENTIAL_CONTRADICTION', steps };
  }
  steps.push({
    step: 'condition_compatibility',
    passed: true,
    detail:
      a.condition || b.condition
        ? `conditions overlap (${a.condition ?? 'unconditional'} / ${b.condition ?? 'unconditional'})`
        : 'both claims unconditional',
  });

  // Evidence sufficiency: contradiction needs evidence on BOTH sides.
  if (a.evidenceId === b.evidenceId) {
    steps.push({ step: 'evidence_sufficiency', passed: false, detail: 'single-sided evidence' });
    return { status: 'INSUFFICIENT_EVIDENCE', steps };
  }
  steps.push({ step: 'evidence_sufficiency', passed: true, detail: 'evidence present on both sides' });

  steps.push({
    step: 'classification',
    passed: true,
    detail: 'opposing explicit claims from distinct sources',
  });
  return reliesOnSuperseded
    ? { status: 'VERIFIED_CONTRADICTION', steps, reclassifiedAs: 'decision_supersession_conflict' }
    : { status: 'VERIFIED_CONTRADICTION', steps };
}

// ---------------------------------------------------------------------------
// Supersession direction
// ---------------------------------------------------------------------------

interface SupersessionInfo {
  /** References this record explicitly supersedes ("supersedes the 2024 policy"). */
  supersedes: string[];
  /** This record states that it is itself superseded. */
  selfSuperseded: boolean;
  /** A supersession mention whose direction could not be determined. */
  ambiguous: boolean;
}

const SELF_REFERENCE = /(?:^|\s)(?:it|this(?:\s+[\w-]+)?)\s*$/i;

function cleanRef(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\s+(?:and|but|which|so)\b.*$/, '')
    .replace(/^(?:the|a|an|our)\s+/, '')
    .trim()
    .split(/\s+/)
    .slice(0, 6)
    .join(' ');
}

export function supersessionInfo(text: string): SupersessionInfo {
  const info: SupersessionInfo = { supersedes: [], selfSuperseded: false, ambiguous: false };
  if (!/supersed|supersession/i.test(text)) return info;
  let explained = 0;
  for (const m of text.matchAll(/\bsupersedes\s+([^.;,!?]+)/gi)) {
    const ref = cleanRef(m[1]!);
    if (ref.length >= 3) info.supersedes.push(ref);
    explained += 1;
  }
  for (const m of text.matchAll(
    /(?:^|[.;!?]\s*)([^.;!?]*?)\b(?:is|was|were|has\s+been|have\s+been)\s+superseded\b(?:\s+by\s+([^.;,!?]+))?/gi,
  )) {
    explained += 1;
    const subj = (m[1] ?? '').trim();
    if (!subj || SELF_REFERENCE.test(subj)) {
      info.selfSuperseded = true;
    } else if (m[2] && /^(?:this|the\s+(?:current|present|new))\b/i.test(m[2].trim())) {
      const ref = cleanRef(subj);
      if (ref.length >= 3) info.supersedes.push(ref);
    } else {
      info.ambiguous = true;
    }
  }
  const bareSelf = text.match(/(?:^|[.;!?:]\s*)superseded\s+by\b/gi)?.length ?? 0;
  if (bareSelf > 0) {
    info.selfSuperseded = true;
    explained += bareSelf;
  }
  const mentionCount = text.match(/supersed|supersession/gi)?.length ?? 0;
  if (mentionCount > explained) info.ambiguous = true;
  return info;
}

function foldText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ');
}

export function mentions(text: string, ref: string): boolean {
  return foldText(text).includes(ref);
}

/** Age in days of the newest evidence record backing a candidate pair. */
function newestEvidenceAgeDays(
  props: Proposition[],
  evidenceById: Map<string, EvidenceRecord>,
  now: Date,
  parsed?: Map<string, number>,
): number {
  let newest = Number.POSITIVE_INFINITY;
  for (const p of props) {
    let t = parsed?.get(p.evidenceId);
    if (t === undefined) {
      const ev = evidenceById.get(p.evidenceId);
      if (!ev) continue;
      t = Date.parse(ev.sourceUpdatedAt || ev.observedAt);
      parsed?.set(p.evidenceId, t);
    }
    if (!Number.isNaN(t)) newest = Math.min(newest, t);
  }
  if (!Number.isFinite(newest)) return 0;
  return Math.max(0, (now.getTime() - newest) / 86_400_000);
}

// ---------------------------------------------------------------------------
// Candidate generation (Layer C)
// ---------------------------------------------------------------------------

interface Candidate {
  type: DetectionType;
  a: Proposition;
  b: Proposition;
}

/** Predicate polarities that directly oppose each other. */
const OPPOSING: Record<string, Record<string, string>> = {
  requiresAdditionalApproval: { true: 'false', false: 'true' },
  approved: { true: 'false', false: 'true' },
  forbidden: { true: 'false', false: 'true' },
  releaseReady: { true: 'false', false: 'true' },
};

/** Detection type for an opposing-polarity pair, by predicate. */
const POLARITY_TYPE: Record<string, DetectionType> = {
  releaseReady: 'release_readiness_discrepancy',
};

/** Content tokens of a subject, singularized and stopword-free. */
const STOPWORDS = new Set(['the', 'a', 'an', 'this', 'that', 'these', 'those', 'is', 'are', 'was', 'were']);

const subjectTokenCache = new Map<string, Set<string>>();
const SUBJECT_TOKEN_CACHE_LIMIT = 4096;

/** Tokens are pure in the subject string, so they are computed once per subject. */
function subjectTokens(subject: string): Set<string> {
  const cached = subjectTokenCache.get(subject);
  if (cached) return cached;
  const tokens = tokenizeSubject(subject);
  if (subjectTokenCache.size >= SUBJECT_TOKEN_CACHE_LIMIT) subjectTokenCache.clear();
  subjectTokenCache.set(subject, tokens);
  return tokens;
}

const singular = (w: string) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

function tokenizeSubject(subject: string): Set<string> {
  return new Set(
    subject
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2 && !STOPWORDS.has(w))
      .map(singular),
  );
}

/**
 * Head nouns that name a KIND of thing, not WHICH thing. "ledger service" and
 * "API gateway service" are two services; the word they share says nothing
 * about whether they are the same one. Only category labels belong here:
 * a word that can on its own identify a subject in the record ("refund",
 * "release", "retention", "access", "data", "deploy", an environment) is
 * distinctive and stays out, so no labelled pair loses its only link.
 * Stored in tokenized form, plurals included ("policies" tokenizes to
 * "policie").
 */
const GENERIC_HEAD_NOUNS: ReadonlySet<string> = new Set(
  [
    // organizational units and software artefacts
    'service',
    'team',
    'squad',
    'system',
    'api',
    'app',
    'application',
    'platform',
    'project',
    'component',
    'module',
    'tool',
    // governance artefacts
    'process',
    'policy',
    'program',
    'programme',
    'change',
    // science-vocabulary heads ("Riemann hypothesis" vs "continuum hypothesis")
    'hypothesis',
    'hypotheses',
    'conjecture',
    'theorem',
  ].flatMap((w) =>
    [w, `${w}s`, `${w}es`, ...(w.endsWith('y') ? [`${w.slice(0, -1)}ies`] : [])].map(singular),
  ),
);

/**
 * Do two subjects name the same thing, or overlapping things? They do when
 * they share a distinctive token. A shared generic head noun alone links
 * them only when one side is nothing BUT generic words that the other also
 * uses: "the service" may refer to "ledger service", while "platform team"
 * and "payments team" are two teams.
 */
export function subjectsCompatible(a: string, b: string): boolean {
  if (a === UNSPECIFIED_SUBJECT || b === UNSPECIFIED_SUBJECT) return true;
  const ta = subjectTokens(a);
  const tb = subjectTokens(b);
  let sharedGeneric = false;
  for (const t of ta) {
    if (!tb.has(t)) continue;
    if (!GENERIC_HEAD_NOUNS.has(t)) return true;
    sharedGeneric = true;
  }
  if (!sharedGeneric) return false;
  const onlyGenericWithin = (x: Set<string>, y: Set<string>) =>
    [...x].every((t) => GENERIC_HEAD_NOUNS.has(t) && y.has(t));
  return onlyGenericWithin(ta, tb) || onlyGenericWithin(tb, ta);
}

const FUNCTION_WORDS = new Set([
  ...STOPWORDS,
  'of',
  'to',
  'in',
  'on',
  'at',
  'by',
  'for',
  'and',
  'or',
  'as',
  'from',
  'with',
]);
/** Every word that tells two scopes apart, short ones included: "EU" / "US", "v1" / "v2", "4.2" / "4.3". */
const scopeTokens = (subject: string): Set<string> =>
  new Set(
    subject
      .toLowerCase()
      .split(/[^a-z0-9.]+/)
      .map((w) => w.replace(/^\.+|\.+$/g, ''))
      .filter((w) => w && !FUNCTION_WORDS.has(w))
      .map(singular),
  );

/**
 * Are two compatible subjects the same scope, or merely overlapping? When
 * both claims are already known to be about the same `environment`, the word
 * naming it is ignored ("production deployments" ≡ "deployments" in
 * production): it is recorded separately and was compared already.
 */
export function compareScope(
  a: string,
  b: string,
  environment: string | null = null,
): 'same' | 'overlap' | 'unspecified' {
  if (a === UNSPECIFIED_SUBJECT || b === UNSPECIFIED_SUBJECT) return 'unspecified';
  const drop = (tokens: Set<string>) =>
    environment ? new Set([...tokens].filter((t) => environmentWord(t) !== environment)) : tokens;
  const ta = drop(scopeTokens(a));
  const tb = drop(scopeTokens(b));
  if (environment && (ta.size === 0 || tb.size === 0)) return 'unspecified';
  if (ta.size !== tb.size) return 'overlap';
  for (const t of ta) if (!tb.has(t)) return 'overlap';
  return 'same';
}

const ORG_WORD = /\b(?:team|squad|guild|group)\b/g;
/** "payments" and "payments team" are one owner; "maria" and "maria chen" may be, so they never verify. */
function compareOwners(a: string, b: string): QuantityComparison {
  const words = (s: string) => new Set(s.replace(ORG_WORD, ' ').split(/\s+/).filter(Boolean));
  const [x, y] = [words(a), words(b)];
  const inside = (p: Set<string>, q: Set<string>) => [...p].every((w) => q.has(w));
  if (inside(x, y) && inside(y, x)) return 'same';
  return inside(x, y) || inside(y, x) ? 'incomparable' : 'different';
}

/** Science values are canonical already and compare exactly. */
const SCIENCE_VALUE = /^value:(?:value|number|status|definition|classification)$/;
type TypedValue = { kind: string; value: number; loose?: boolean };
const MONTH = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/;
/** A value as a number of one kind: a date, a duration, a size, an amount, or a count of something. */
function typedValue(raw: string): TypedValue | null {
  const v = raw.replace(/^(?:currently|now|still|already|exactly)\s+/, '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v) || (MONTH.test(v) && /\d/.test(v))) {
    const t = Date.parse(/^\d{4}-/.test(v) ? v : `${v} UTC`);
    return Number.isNaN(t) ? null : { kind: `date${/\d{4}/.test(v) ? '' : '-no-year'}`, value: t };
  }
  const m =
    v.match(/^([$€£]\s?)?(\d[\d,]*(?:\.\d+)?)\s*(k|m|thousand|million)?(?![a-z\d])\s*(.*)$/) ??
    v.match(/^()(\d[\d,]*(?:\.\d+)?)()\s*(.*)$/);
  if (!m) return null;
  const n = parseAmount(`${m[2]}${m[3] ?? ''}`);
  if (n === null) return null;
  const rest = m[4]!.trim();
  const base = rest ? baseUnit(rest) : null;
  if (base)
    return {
      kind: base.unit,
      value: n * base.factor,
      loose: base.unit === 'byte' || /month|year/.test(rest),
    };
  return { kind: `n:${rest.replace(/^(?:usd|eur|gbp|dollars|euros|pounds)\b\s*/, '')}`, value: n };
}

/** Values verify a conflict only when both are the same kind of thing. */
function compareValues(a: string, b: string): QuantityComparison {
  if (a === b) return 'same';
  const [x, y] = [typedValue(a), typedValue(b)];
  if (!x && !y) return a.split(' ').length <= 2 && b.split(' ').length <= 2 ? 'different' : 'incomparable';
  if (!x || !y || x.kind !== y.kind) return 'incomparable';
  // Months and years, and decimal against binary sizes, are not exact: allow 3%.
  const slack = x.loose || y.loose ? 0.03 : 1e-9;
  return Math.abs(x.value - y.value) <= slack * Math.max(Math.abs(x.value), Math.abs(y.value))
    ? 'same'
    : 'different';
}

const ACTION_FILLER = new Set([
  'to',
  'be',
  'the',
  'a',
  'an',
  'any',
  'directly',
  'from',
  'in',
  'into',
  'of',
  'at',
  'with',
  'their',
]);
const SCOPING =
  /\b(?:on|during|before|after|between|through|until|unless|except|if|once|when|while|without|on(?:ly)?)\b/i;
const RULE_STRENGTH = /\bwithout\s+(?:an?\s+)?(?:[\w-]+\s+){0,2}(?:exceptions?|waivers?|carve-?outs?)\b/gi;
/**
 * A prohibition and a permission only meet when they are about the same act:
 * "must not write to X" says nothing about "allowed to read X", and "not
 * allowed on Fridays" nothing certain about "allowed on Tuesday".
 */
export function compareActs(a: Proposition, b: Proposition): 'same' | 'overlap' | 'different' {
  // "without a DPA" only narrows the rule for a claim that speaks of the DPA.
  const clean = (p: Proposition, other: Proposition) =>
    (p.tail ?? '')
      .replace(RULE_STRENGTH, ' ')
      .replace(/\bwithout\s+(?:an?\s+|the\s+)?([\w-]+)/gi, (m, x: string) =>
        new RegExp(`\\b${x}\\b`, 'i').test(other.originalText) ? m : ' ',
      )
      .toLowerCase()
      .trim();
  const [x, y] = [clean(a, b), clean(b, a)];
  const words = (s: string) =>
    s
      .split(/[^a-z0-9.]+/)
      .filter((w) => w && !ACTION_FILLER.has(w))
      .map(singular);
  const [ax, ay] = [x.startsWith('to ') ? words(x) : null, y.startsWith('to ') ? words(y) : null];
  if (ax && ay) {
    if (ax[0] !== ay[0]) return 'different';
    const [sx, sy] = [new Set(ax), new Set(ay)];
    return sx.size === sy.size && [...sx].every((w) => sy.has(w)) ? 'same' : 'overlap';
  }
  if (ax || ay) return 'overlap';
  return x !== y && (SCOPING.test(x) || SCOPING.test(y)) ? 'overlap' : 'same';
}

/**
 * Do two claims state the same object? Quantities compare at the precision
 * both sides support; a quantity never compares with a bare string.
 */
export function compareObjects(a: Proposition, b: Proposition): QuantityComparison {
  if (a.quantity && b.quantity) return compareQuantities(a.quantity, b.quantity);
  if (a.quantity || b.quantity) return 'incomparable';
  if (a.predicate === 'owner') return compareOwners(a.object, b.object);
  if (a.predicate.startsWith('value:') && !SCIENCE_VALUE.test(a.predicate))
    return compareValues(a.object, b.object);
  return a.object === b.object ? 'same' : 'different';
}

/**
 * Generate candidate conflicts from normalized propositions:
 *  - opposing polarity on the same predicate, unless explicit numeric
 *    conditions put the two claims on disjoint ranges;
 *  - two different named owners for the same subject;
 *  - two different values for the same single-valued attribute
 *    (thresholds, limits, retention periods, deadlines).
 * Claims scoped to two different environments ("in staging" / "in
 * production") are about different things and never become candidates.
 */
export function generateCandidates(propositions: Proposition[]): Candidate[] {
  // Only propositions on the same predicate can ever conflict, so each one is
  // compared with the later members of its own predicate bucket instead of
  // with every later proposition. Pairs are still visited in ascending
  // (i, j) order, so the candidate list is identical to the all-pairs scan.
  const laterByPredicate = new Map<string, number[]>();
  propositions.forEach((p, i) => {
    const bucket = laterByPredicate.get(p.predicate);
    if (bucket) bucket.push(i);
    else laterByPredicate.set(p.predicate, [i]);
  });
  const position = new Map<number, number>();
  for (const bucket of laterByPredicate.values()) bucket.forEach((idx, k) => position.set(idx, k));

  const candidates: Candidate[] = [];
  for (let i = 0; i < propositions.length; i++) {
    const a = propositions[i]!;
    const opposing = Object.hasOwn(OPPOSING, a.predicate) ? OPPOSING[a.predicate] : undefined;
    const isOwner = a.predicate === 'owner';
    const isValue = a.predicate.startsWith('value:');
    if (!opposing && !isOwner && !isValue) continue; // this predicate never forms a candidate
    const bucket = laterByPredicate.get(a.predicate)!;
    for (let k = position.get(i)! + 1; k < bucket.length; k++) {
      const b = propositions[bucket[k]!]!;
      if (opposing) {
        if (opposing[a.object] !== b.object) continue;
      } else {
        const cmp = compareObjects(a, b);
        if (cmp === 'same' || (cmp === 'incomparable' && (a.quantity || b.quantity))) continue;
      }
      if (!subjectsCompatible(a.subject, b.subject)) continue;
      if (environmentsDisjoint(a, b)) continue;

      if (opposing) {
        if (conditionsOverlap(a.condition, b.condition) === false) continue;
        if (a.predicate === 'forbidden' && compareActs(a, b) === 'different') continue;
        candidates.push({ type: POLARITY_TYPE[a.predicate] ?? 'direct_semantic_contradiction', a, b });
      } else if (isOwner) {
        candidates.push({ type: 'ownership_inconsistency', a, b });
      } else {
        candidates.push({ type: 'incompatible_requirements', a, b });
      }
    }
  }
  return candidates;
}

// ---------------------------------------------------------------------------
// Full analysis pipeline
// ---------------------------------------------------------------------------

/** Short, type-specific clause explaining WHY a verified pair conflicts. */
function describeConflict(type: DetectionType, c: Candidate, steps: VerificationStep[]): string {
  switch (type) {
    case 'ownership_inconsistency':
      return ` — "${c.a.subject}" has two stated owners (${c.a.object} vs ${c.b.object})`;
    case 'incompatible_requirements':
      return ` — ${c.a.predicate.slice('value:'.length).replace(/-/g, ' ')} for "${c.a.subject}" stated as ${c.a.object} and ${c.b.object}`;
    case 'decision_supersession_conflict':
      return ` — ${steps.find((s) => s.step === 'supersession_check')?.detail ?? 'relies on a superseded decision'}`;
    case 'release_readiness_discrepancy':
      return ` — "${c.a.subject}" is declared release-ready while a blocker is recorded`;
    default:
      return c.a.condition || c.b.condition
        ? ` — ${steps.find((s) => s.step === 'condition_compatibility')?.detail ?? ''}`
        : '';
  }
}

/**
 * Analyze an evidence set. If the caller reports an integration failure,
 * analysis reports ANALYSIS_FAILED rather than silently returning empty
 * (which would falsely imply "consistent").
 */
export function analyze(input: AnalysisInput, failure: AnalysisFailure | null = null): AnalysisResult {
  const now = input.now ?? new Date();

  if (failure) {
    return {
      status: 'ANALYSIS_FAILED',
      findings: [],
      failure,
      evaluatedAt: now.toISOString(),
    };
  }

  if (input.evidence.length === 0 || input.propositions.length === 0) {
    // Fundamental invariant: no evidence → no verified contradiction.
    return {
      status: 'INSUFFICIENT_EVIDENCE',
      findings: [],
      failure: null,
      evaluatedAt: now.toISOString(),
    };
  }

  const evidenceById = new Map(input.evidence.map((e) => [e.id, e]));
  const candidates = generateCandidates(input.propositions);

  // A contradiction claim requires evidence on both sides; with fewer than two
  // records that state a claim there is nothing to oppose and nothing is
  // verifiable. Chatter ("thanks", logs) is not a second side: counting it
  // would turn a one-sided issue into a false "consistent".
  const claimSources = new Set(input.propositions.map((p) => p.evidenceId)).size;
  if (claimSources < 2 || candidates.length === 0) {
    return {
      status: claimSources < 2 ? 'INSUFFICIENT_EVIDENCE' : 'CONSISTENT',
      findings: [],
      failure: null,
      evaluatedAt: now.toISOString(),
    };
  }

  const findings: Finding[] = [];
  const findingIds = new Set<string>();
  const seen = new Set<string>();
  const statuses = new Set<ContradictionStatus>();
  const exceptions: HonoredException[] = [];
  const exceptionKeys = new Set<string>();
  const memo = newVerificationMemo();
  const evidenceTimes = new Map<string, number>();
  // findingIdFor's key, minus the parts that vary per finding, built once.
  const idPrefix = `${input.tenantId}|${input.affectedWork
    .map((w) => w.key)
    .sort()
    .join(',')}|`;

  for (const c of candidates) {
    const { status, steps, reclassifiedAs, exception } = verifyCandidate(c.a, c.b, evidenceById, now, memo);
    const type: DetectionType = reclassifiedAs ?? c.type;
    statuses.add(status);
    if (exception) {
      const key = `${exception.evidenceId}\u0000${exception.rule.evidenceId}`;
      if (!exceptionKeys.has(key)) {
        exceptionKeys.add(key);
        exceptions.push(exception);
      }
    }
    if (status === 'VERIFIED_CONTRADICTION' || status === 'POTENTIAL_CONTRADICTION') {
      // Duplicate detection: same two evidence ids → one finding.
      const [lo, hi] =
        c.a.evidenceId <= c.b.evidenceId
          ? [c.a.evidenceId, c.b.evidenceId]
          : [c.b.evidenceId, c.a.evidenceId];
      const dedupeKey = `${lo}|${hi}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const failedStep = steps.find((s) => !s.passed);
      const assessment: SeverityAssessment = assessSeverity(
        {
          detectionType: type,
          evidenceStrength: status === 'VERIFIED_CONTRADICTION' ? 1 : 0.5,
          affectedWorkCount: input.affectedWork.length,
          // Real age of the pair's evidence — a hardcoded 0 would make the
          // recency term always maximal and inflate severity (defect CC-005).
          newestEvidenceAgeDays: newestEvidenceAgeDays([c.a, c.b], evidenceById, now, evidenceTimes),
          hasVerifiedDependency: false,
        },
        now,
      );

      const failing = status === 'POTENTIAL_CONTRADICTION' && failedStep;
      // Same key as findingIdFor({tenantId, affectedKeys, type, evidenceIds}).
      let findingId = findingIdFromKey(`${idPrefix}${type}|${lo},${hi}`);
      // Same pair and type twice in one run (different propositions): keep ids unique.
      for (let n = 2; findingIds.has(findingId); n++) findingId = `${findingId.replace(/-\d+$/, '')}-${n}`;
      findingIds.add(findingId);
      findings.push({
        findingId,
        tenantId: input.tenantId,
        type,
        status,
        explanation: failing
          ? `${type.replace(/_/g, ' ')} candidate downgraded to ${status}: ${failedStep.detail}. Evidence: ${[c.a.evidenceId, c.b.evidenceId].join(', ')}`
          : `${type.replace(/_/g, ' ')} verified between "${c.a.originalText}" and "${c.b.originalText}"${describeConflict(type, c, steps)}. Evidence: ${[c.a.evidenceId, c.b.evidenceId].join(', ')}`,
        supportingEvidenceIds: [c.a.evidenceId, c.b.evidenceId],
        competingClaims: [
          { statement: c.a.originalText, evidenceId: c.a.evidenceId },
          { statement: c.b.originalText, evidenceId: c.b.evidenceId },
        ],
        confidence: assessment.confidence,
        severity: assessment.severity,
        detectedAt: now.toISOString(),
        affectedWork: input.affectedWork,
        provenance: [c.a, c.b].map((p) => {
          const digest = evidenceById.get(p.evidenceId)?.contentDigest;
          return {
            evidenceId: p.evidenceId,
            sourceSystem: p.sourceSystem,
            sourceObjectId: p.sourceObjectId,
            ...(digest ? { contentDigest: digest } : {}),
          };
        }),
      });
    }
  }

  const hasVerified = statuses.has('VERIFIED_CONTRADICTION');
  const hasPotential = statuses.has('POTENTIAL_CONTRADICTION');
  const overall: ContradictionStatus = hasVerified
    ? 'VERIFIED_CONTRADICTION'
    : hasPotential
      ? 'POTENTIAL_CONTRADICTION'
      : statuses.has('STALE_EVIDENCE')
        ? 'STALE_EVIDENCE'
        : statuses.has('ACCESS_RESTRICTED')
          ? 'ACCESS_RESTRICTED'
          : 'CONSISTENT';

  return {
    status: overall,
    findings,
    failure: null,
    evaluatedAt: now.toISOString(),
    ...(exceptions.length ? { exceptions } : {}),
  };
}
