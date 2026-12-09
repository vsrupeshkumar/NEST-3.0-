/**
 * Rulings (0.10.0): the responsible person's decision on a disagreement.
 *
 * A finding says two sources disagree. A ruling says which claim stands:
 * `uphold` one side, or keep the rule and grant the deviating side a
 * time-boxed `exception`. It is stored with the remediation proposal, so the
 * payload digest the second person approves covers the ruling itself, and it
 * carries everything a later re-hearing needs to judge the original question
 * again: the question, the ruled claim, every overruled claim and the text
 * digest of each source at ruling time.
 *
 * A ruling acts on the record in one of two ways, both executed only after a
 * second person approves:
 *   - record_ruling: an authenticated ruling notice on the issue supersedes
 *     overruled comments (history). It never "fixes" a living source;
 *   - correct_requirement: the issue description (a living source) is edited
 *     to state the ruled decision, and the notice is posted as well.
 *
 * Everything here is deterministic: no model is involved.
 */
import {
  assessAuthority,
  isLivingSource,
  sourceKindOf,
  type AuthorityAssessment,
  type SourceKind,
} from './authority';
import { conditionsOverlap } from './conditions';
import { environmentsDisjoint, subjectsCompatible } from './contradiction';
import { digestPayload, sha256Hex } from './digest';
import { normalizeEvidence } from './normalizer';
import type { EvidenceRecord, Finding, Proposition, SourceSystem } from './types';

/** What is being disagreed about. */
export interface Question {
  predicate: string;
  subject: string;
  condition: string | null;
  environment: string | null;
}

export function questionOf(p: Proposition): Question {
  return {
    predicate: p.predicate,
    subject: p.subject,
    condition: p.condition,
    environment: p.environment ?? null,
  };
}

/** Is a claim about this question? The same rules candidate generation uses. */
export function onQuestion(q: Question, p: Proposition): boolean {
  if (p.predicate !== q.predicate) return false;
  if (!subjectsCompatible(q.subject, p.subject)) return false;
  if (environmentsDisjoint({ environment: q.environment }, p)) return false;
  return conditionsOverlap(q.condition, p.condition) !== false;
}

const PREDICATE_WORDS: Record<string, string> = {
  requiresAdditionalApproval: 'does it require approval',
  approved: 'is it approved',
  forbidden: 'is it forbidden',
  releaseReady: 'is it ready for release',
  owner: 'who owns it',
};

export function describeQuestion(q: Question): string {
  const what = q.predicate.startsWith('value:')
    ? `what is the ${q.predicate.slice('value:'.length).replace(/-/g, ' ')}`
    : (PREDICATE_WORDS[q.predicate] ?? q.predicate.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase());
  return `${q.subject}: ${what}${q.condition ? ` (${q.condition})` : ''}${q.environment ? ` in ${q.environment}` : ''}?`;
}

/** One claim on a question, pinned to the exact source text it was read from. */
export interface ClaimRef {
  statement: string;
  /** The claim's answer to the question (the proposition object). */
  answer: string;
  evidenceId: string;
  sourceSystem: SourceSystem;
  sourceObjectId: string;
  sourceKind: SourceKind;
  /** Living sources must be corrected; comments are history. */
  living: boolean;
  /** SHA-256 of the source's evidence text (position independent). */
  textDigest: string;
  /** Source last-updated time; for comments, when it was posted. */
  sourceUpdatedAt: string;
  hedged?: boolean;
}

export async function claimRefFor(p: Proposition, ev: EvidenceRecord, issueKey: string): Promise<ClaimRef> {
  const sourceKind = sourceKindOf(ev.sourceSystem, ev.sourceObjectId, issueKey);
  return {
    statement: p.originalText,
    answer: p.object,
    evidenceId: ev.id,
    sourceSystem: ev.sourceSystem,
    sourceObjectId: ev.sourceObjectId,
    sourceKind,
    living: isLivingSource(sourceKind),
    textDigest: await sha256Hex(ev.extractedText),
    sourceUpdatedAt: ev.sourceUpdatedAt,
    ...(p.hedged ? { hedged: true } : {}),
  };
}

/** "decision record (Confluence page 9001)", "comment on PAY-142 #2 (2026-11-03)". */
export function sourceLabel(c: Pick<ClaimRef, 'sourceKind' | 'sourceObjectId' | 'sourceUpdatedAt'>): string {
  const id = c.sourceObjectId;
  switch (c.sourceKind) {
    case 'decision_record':
      return id.startsWith('confluence:page:')
        ? `decision record (Confluence page ${id.slice('confluence:page:'.length)})`
        : `decision record (${id})`;
    case 'requirement':
      return `requirement (${id} description)`;
    case 'linked_issue':
      return `linked issue ${id}`;
    case 'comment': {
      const [key, , n] = id.split(':');
      const when = c.sourceUpdatedAt ? `, ${c.sourceUpdatedAt.slice(0, 10)}` : '';
      return `comment on ${key} #${n ?? '?'}${when}`;
    }
    default:
      return id;
  }
}

/** Every claim on a question in an evidence set, in evidence order. */
export async function claimsOnQuestion(
  q: Question,
  evidence: EvidenceRecord[],
  propositions: Proposition[],
  issueKey: string,
): Promise<ClaimRef[]> {
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const out: ClaimRef[] = [];
  for (const p of propositions) {
    const ev = byId.get(p.evidenceId);
    if (!ev || !onQuestion(q, p)) continue;
    if (out.some((c) => c.evidenceId === ev.id && c.statement === p.originalText)) continue;
    out.push(await claimRefFor(p, ev, issueKey));
  }
  return out;
}

export type RulingKind = 'uphold' | 'exception';
export type RulingAction = 'record_ruling' | 'correct_requirement';

export interface Ruling {
  id: string;
  tenantId: string;
  issueKey: string;
  caseId: string;
  findingId: string;
  kind: RulingKind;
  action: RulingAction;
  question: Question;
  /** The claim that stands (for an exception: the rule that stays in force). */
  ruled: ClaimRef;
  /** Every claim on the question that opposed the ruled answer when the ruling was drafted. */
  overruled: ClaimRef[];
  /** Exception rulings only: last day the exception applies (YYYY-MM-DD). */
  expiresAt: string | null;
  rationale: string;
  /** What ContextCourt recommended, and whether the person followed it. */
  recommendation: { statement: string | null; followed: boolean; basis: string; reasons: string[] };
  /** correct_requirement only: the exact sentence replaced in the description. */
  correction: { find: string; replace: string } | null;
  ruledBy: string;
  createdAt: string;
}

export class RulingError extends Error {
  constructor(
    message: string,
    public readonly code: 'NOT_FOUND' | 'INVALID' | 'UNSAFE_CORRECTION',
  ) {
    super(message);
    this.name = 'RulingError';
  }
}

function findSide(propositions: Proposition[], claim: { statement: string; evidenceId: string }) {
  return propositions.find((p) => p.evidenceId === claim.evidenceId && p.originalText === claim.statement);
}

export interface RulingOptions {
  findingId: string;
  question: Question;
  questionText: string;
  /** The finding's two sides, as claims on the question. */
  sides: ClaimRef[];
  /** Every claim on the question in the current evidence. */
  claims: ClaimRef[];
  recommendation: AuthorityAssessment & { statement: string | null };
  /** Per side: can upholding it correct the requirement directly? */
  canCorrectRequirement: boolean[];
}

/** The two sides of a finding, which one should stand and why, and what can be done. */
export async function rulingOptions(args: {
  finding: Finding;
  evidence: EvidenceRecord[];
  propositions: Proposition[];
  issueKey: string;
}): Promise<RulingOptions> {
  const { finding, evidence, propositions, issueKey } = args;
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const pairs = finding.competingClaims.slice(0, 2).map((c) => {
    const p = findSide(propositions, c);
    const ev = byId.get(c.evidenceId);
    return p && ev ? { p, ev } : null;
  });
  if (pairs.length < 2 || pairs.some((x) => !x)) {
    throw new RulingError(
      'a side of this finding is no longer stated in its source; analyse the issue again',
      'NOT_FOUND',
    );
  }
  const [a, b] = pairs as Array<{ p: Proposition; ev: EvidenceRecord }>;
  const q = questionOf(a!.p);
  const sides = [await claimRefFor(a!.p, a!.ev, issueKey), await claimRefFor(b!.p, b!.ev, issueKey)];
  const claims = await claimsOnQuestion(q, evidence, propositions, issueKey);
  const assessment = assessAuthority([
    {
      text: a!.ev.extractedText,
      kind: sides[0]!.sourceKind,
      updatedAt: a!.ev.sourceUpdatedAt || null,
      hedged: !!a!.p.hedged,
      label: sourceLabel(sides[0]!),
    },
    {
      text: b!.ev.extractedText,
      kind: sides[1]!.sourceKind,
      updatedAt: b!.ev.sourceUpdatedAt || null,
      hedged: !!b!.p.hedged,
      label: sourceLabel(sides[1]!),
    },
  ]);
  return {
    findingId: finding.findingId,
    question: q,
    questionText: describeQuestion(q),
    sides,
    claims,
    recommendation: {
      ...assessment,
      statement: assessment.recommended === null ? null : sides[assessment.recommended]!.statement,
    },
    canCorrectRequirement: sides.map(
      (upheld) =>
        claims.filter((c) => c.answer !== upheld.answer && c.sourceKind === 'requirement').length === 1,
    ),
  };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Draft a ruling: validate the choice against the current evidence. */
export async function buildRuling(args: {
  tenantId: string;
  issueKey: string;
  caseId: string;
  finding: Finding;
  evidence: EvidenceRecord[];
  propositions: Proposition[];
  /** Index (0/1) of the finding side the person upholds. */
  upheldSide: 0 | 1;
  kind: RulingKind;
  action: RulingAction;
  expiresAt?: string | null;
  rationale: string;
  /** correct_requirement: replacement sentence; defaults to the ruled statement. */
  replacement?: string | null;
  ruledBy: string;
  now: Date;
}): Promise<Ruling> {
  const options = await rulingOptions(args);
  const ruled = options.sides[args.upheldSide]!;
  if (ruled.hedged) {
    throw new RulingError('a hedged claim cannot be upheld; ask its author for a firm statement', 'INVALID');
  }
  const rationale = args.rationale.trim();
  if (!rationale) throw new RulingError('a ruling needs a rationale', 'INVALID');
  const overruled = options.claims.filter((c) => c.answer !== ruled.answer);
  if (!overruled.length) {
    throw new RulingError('no claim opposes the upheld one any more; nothing to rule on', 'INVALID');
  }

  let expiresAt: string | null = null;
  if (args.kind === 'exception') {
    expiresAt = args.expiresAt ?? null;
    if (!expiresAt || !DAY.test(expiresAt) || Number.isNaN(Date.parse(expiresAt))) {
      throw new RulingError('an exception needs an expiry date (YYYY-MM-DD)', 'INVALID');
    }
    if (expiresAt <= args.now.toISOString().slice(0, 10)) {
      throw new RulingError('an exception must expire in the future', 'INVALID');
    }
    if (args.action !== 'record_ruling') {
      throw new RulingError('an exception is recorded, it does not correct a source', 'INVALID');
    }
  }

  let correction: Ruling['correction'] = null;
  if (args.action === 'correct_requirement') {
    const targets = overruled.filter((c) => c.sourceKind === 'requirement');
    if (targets.length !== 1) {
      throw new RulingError(
        targets.length
          ? 'the requirement states the overruled claim more than once; correct it by hand'
          : 'the requirement does not state an overruled claim; record the ruling instead',
        'UNSAFE_CORRECTION',
      );
    }
    const target = targets[0]!;
    const requirement = args.evidence.find((e) => e.id === target.evidenceId)!;
    const occurrences = requirement.extractedText.split(target.statement).length - 1;
    if (occurrences !== 1) {
      throw new RulingError('the overruled sentence cannot be located exactly once', 'UNSAFE_CORRECTION');
    }
    const replace = (args.replacement ?? '').trim() || ruled.statement;
    const states = normalizeEvidence({ ...requirement, extractedText: replace }).filter((p) =>
      onQuestion(options.question, p),
    );
    if (!states.some((p) => p.object === ruled.answer) || states.some((p) => p.object !== ruled.answer)) {
      throw new RulingError(
        'the replacement sentence must state the ruled decision, and only that',
        'UNSAFE_CORRECTION',
      );
    }
    correction = { find: target.statement, replace };
  }

  const createdAt = args.now.toISOString();
  const recommended = options.recommendation.recommended;
  const id = `rul_${(
    await digestPayload({
      findingId: args.finding.findingId,
      ruled: ruled.textDigest,
      statement: ruled.statement,
      kind: args.kind,
      action: args.action,
      createdAt,
    })
  ).slice(0, 16)}`;
  return {
    id,
    tenantId: args.tenantId,
    issueKey: args.issueKey,
    caseId: args.caseId,
    findingId: args.finding.findingId,
    kind: args.kind,
    action: args.action,
    question: options.question,
    ruled,
    overruled,
    expiresAt,
    rationale,
    recommendation: {
      statement: options.recommendation.statement,
      followed: recommended === args.upheldSide,
      basis: options.recommendation.basis,
      reasons: options.recommendation.reasons,
    },
    correction,
    ruledBy: args.ruledBy,
    createdAt,
  };
}

/**
 * The ruling notice posted on the issue (the approver line and the trace
 * marker are appended when it is executed). It quotes both claims on purpose:
 * a person reading Jira sees exactly what was decided. Authenticated notices
 * are excluded from claim extraction; a forged or edited one is ordinary text.
 */
export function rulingNoticeText(r: Ruling): string {
  const lines = [
    r.kind === 'exception' ? 'ContextCourt ruling: time-boxed exception' : 'ContextCourt ruling',
    `Question: ${describeQuestion(r.question)}`,
    `Current decision: "${r.ruled.statement}" (${sourceLabel(r.ruled)})`,
    ...r.overruled.map((o) =>
      r.kind === 'exception'
        ? `Exception until ${r.expiresAt}: "${o.statement}" (${sourceLabel(o)})`
        : `Overruled: "${o.statement}" (${sourceLabel(o)})`,
    ),
  ];
  if (r.kind === 'uphold') {
    for (const o of r.overruled.filter((c) => c.living)) {
      lines.push(
        r.correction && o.sourceKind === 'requirement'
          ? `Corrected: the ${r.issueKey} description now states the current decision.`
          : `Correction ordered: the owner of the ${sourceLabel(o)} must update it.`,
      );
    }
  }
  lines.push(`Rationale: ${r.rationale}`, `Ruled by: ${r.ruledBy}`, `Ruling: ${r.id}`);
  return lines.join('\n');
}

export const NOTICE_MARKER = /\[contextcourt:(prop_[A-Za-z0-9_-]+)\]/;

/** What the store knows about an executed ruling proposal's notice. */
export interface NoticeRecord {
  proposalId: string;
  /** Digest of the notice as evidence text, captured at read-back; null if never read back. */
  noticeTextDigest: string | null;
}

export interface NoticeAuthentication {
  /** evidence id → proposal id, for notices that match a stored, read-back ruling exactly. */
  authentic: Map<string, string>;
  /** evidence id → proposal id, for records that carry a ruling's marker but are not its notice. */
  tampered: Map<string, string>;
}

/**
 * A record is an authenticated ruling notice only if its marker names a
 * stored ruling proposal whose notice was read back, AND its text digest is
 * the one captured then. A pasted, forged or edited marker proves nothing.
 */
export async function authenticateNotices(
  evidence: EvidenceRecord[],
  records: NoticeRecord[],
): Promise<NoticeAuthentication> {
  const byId = new Map(records.map((r) => [r.proposalId, r]));
  const authentic = new Map<string, string>();
  const tampered = new Map<string, string>();
  for (const ev of evidence) {
    const proposalId = NOTICE_MARKER.exec(ev.extractedText)?.[1];
    const record = proposalId ? byId.get(proposalId) : undefined;
    if (!proposalId || !record) continue;
    if (record.noticeTextDigest && (await sha256Hex(ev.extractedText)) === record.noticeTextDigest) {
      authentic.set(ev.id, proposalId);
    } else {
      tampered.set(ev.id, proposalId);
    }
  }
  return { authentic, tampered };
}

function claimKey(c: ClaimRef): string {
  return [
    c.answer,
    c.living ? c.sourceObjectId : 'comment',
    c.textDigest,
    c.living ? '' : c.sourceUpdatedAt,
  ].join('|');
}

/**
 * Fingerprint of the evidence a ruling was made on: every claim on the
 * question with its exact source text. Bound into the approval; recomputed
 * from a fresh read before anything is written.
 */
export async function evidenceFingerprint(claims: ClaimRef[]): Promise<string> {
  return digestPayload([...new Set(claims.map(claimKey))].sort());
}

/** Human-readable differences between two claim sets (what changed since approval). */
export function fingerprintChanges(before: ClaimRef[], after: ClaimRef[]): string[] {
  const a = new Map(before.map((c) => [claimKey(c), c]));
  const b = new Map(after.map((c) => [claimKey(c), c]));
  const out: string[] = [];
  for (const [k, c] of a) {
    if (!b.has(k)) out.push(`"${c.statement}" (${sourceLabel(c)}) changed or was removed`);
  }
  for (const [k, c] of b) {
    if (!a.has(k)) out.push(`new claim on the question: "${c.statement}" (${sourceLabel(c)})`);
  }
  return out;
}

/**
 * The exact notice body written to Jira: the ruling text, the approver on
 * record and the proposal's trace marker.
 */
export function renderNotice(r: Ruling, approverId: string, proposalId: string): string {
  return `${rulingNoticeText(r)}\nApproved by: ${approverId}\n[contextcourt:${proposalId}]`;
}
