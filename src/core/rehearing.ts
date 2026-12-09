/**
 * Re-hearing (0.10.0): is the original disagreement actually gone?
 *
 * A write that landed proves the write, not the resolution. After a ruling is
 * applied, every source is read again, authenticated ruling notices are set
 * aside, the ruling is applied, the real engine is run, and the ORIGINAL
 * QUESTION is judged again — not the write:
 *
 *   RESOLVED          no claim on the question opposes the ruled decision, the
 *                     ruled decision is still stated in its source, and every
 *                     source the ruling rests on was read
 *                     (mode: source_corrected | superseded_by_ruling | exception_in_force);
 *   ORDER_PENDING     the only remaining opposition is an overruled LIVING source
 *                     (a decision page, the requirement) whose correction was
 *                     ordered but not done;
 *   STILL_CONFLICTING the disagreement is still there;
 *   REOPENED          it was resolved or pending at the previous hearing and now
 *                     is not (a comment re-asserts the overruled claim, the
 *                     ruled decision changed, an overruled comment was edited,
 *                     the exception expired, the ruling notice was removed);
 *   CANNOT_CONFIRM    a source the ruling rests on cannot be read or is no
 *                     longer linked, or the ruled decision is no longer stated.
 *                     Unreadable is never counted as resolved.
 *
 * Positive evidence of a dispute outranks unknowns: a readable conflict is
 * reported even when another source is unreadable. Applying a ruling can only
 * remove claims from consideration, and only claims it names, so it can never
 * create a contradiction (verification still only downgrades).
 */
import { generateCandidates, newVerificationMemo, verifyCandidate } from './contradiction';
import { digestPayload, sha256Hex } from './digest';
import { normalizeAll } from './normalizer';
import {
  authenticateNotices,
  onQuestion,
  sourceLabel,
  type ClaimRef,
  type NoticeRecord,
  type Ruling,
} from './ruling';
import type { EvidenceRecord } from './types';

export type ResolutionVerdict =
  'RESOLVED' | 'ORDER_PENDING' | 'STILL_CONFLICTING' | 'REOPENED' | 'CANNOT_CONFIRM';
export type ResolutionMode = 'source_corrected' | 'superseded_by_ruling' | 'exception_in_force';

export interface SourceCheck {
  role: 'ruled' | 'overruled';
  statement: string;
  label: string;
  sourceObjectId: string;
  living: boolean;
  /** Text digest when the ruling was made. */
  before: string;
  /** Text digest now; null when absent or unreadable. */
  after: string | null;
  state: 'unchanged' | 'changed' | 'removed' | 'unreadable';
  /** Does the source still state its claim? null when that cannot be known. */
  statesClaim: boolean | null;
  /** Set aside by the ruling (a superseded comment, an exception in force). */
  excused: boolean;
}

export interface RemainingConflict {
  status: 'VERIFIED_CONTRADICTION' | 'POTENTIAL_CONTRADICTION';
  claims: [string, string];
  evidenceIds: [string, string];
  /** Only an ordered correction of an overruled living source is outstanding. */
  orderPending: boolean;
}

export type NoticeState = 'authentic' | 'missing' | 'tampered' | 'not_posted';

export interface ResolutionCertificate {
  proposalId: string;
  rulingId: string;
  tenantId: string;
  issueKey: string;
  findingId: string;
  verdict: ResolutionVerdict;
  mode: ResolutionMode | null;
  reasons: string[];
  conflicts: RemainingConflict[];
  sources: SourceCheck[];
  notice: NoticeState;
  previousVerdict: ResolutionVerdict | null;
  /** The write read-back, reported next to — never instead of — the verdict. */
  writeReadBack: 'VERIFIED' | 'MISMATCH' | 'UNVERIFIED' | null;
  heardAt: string;
  /** Seal over the canonical content of this certificate. */
  digest: string;
}

export interface RehearingInput {
  proposalId: string;
  ruling: Ruling;
  /** Every record readable now, read as the requesting user. */
  evidence: EvidenceRecord[];
  /** Source object ids or issue keys that exist but could not be read. */
  unreadable: string[];
  /** Executed ruling proposals of the tenant, to authenticate notices. */
  notices: NoticeRecord[];
  /** Whether this ruling's notice was written (the proposal executed). */
  noticePosted: boolean;
  previous: ResolutionVerdict | null;
  writeReadBack?: ResolutionCertificate['writeReadBack'];
  now: Date;
}

const SETTLED: ReadonlyArray<ResolutionVerdict | null> = ['RESOLVED', 'ORDER_PENDING'];

export async function rehear(input: RehearingInput): Promise<ResolutionCertificate> {
  const { ruling, now } = input;
  const q = ruling.question;
  const reasons: string[] = [];

  // 1. Authenticated notices are records of the ruling, not claims.
  const auth = await authenticateNotices(input.evidence, input.notices);
  const notice: NoticeState = !input.noticePosted
    ? 'not_posted'
    : [...auth.authentic.values()].includes(input.proposalId)
      ? 'authentic'
      : [...auth.tampered.values()].includes(input.proposalId)
        ? 'tampered'
        : 'missing';
  const records = input.evidence.filter((e) => !auth.authentic.has(e.id));
  const propositions = normalizeAll(records);
  const digests = new Map<string, string>();
  for (const e of records) digests.set(e.id, await sha256Hex(e.extractedText));
  const unreadable = new Set(input.unreadable);

  // 2. Find every source the ruling rests on, as it is now.
  const locate = (c: ClaimRef): { ev: EvidenceRecord | null; state: SourceCheck['state'] } => {
    if (c.living) {
      const ev = records.find(
        (e) => e.sourceSystem === c.sourceSystem && e.sourceObjectId === c.sourceObjectId,
      );
      if (ev) return { ev, state: digests.get(ev.id) === c.textDigest ? 'unchanged' : 'changed' };
      return { ev: null, state: unreadable.has(c.sourceObjectId) ? 'unreadable' : 'removed' };
    }
    const issue = c.sourceObjectId.split(':')[0]!;
    if (unreadable.has(issue)) return { ev: null, state: 'unreadable' };
    const comments = records.filter(
      (e) => e.sourceSystem === c.sourceSystem && e.sourceObjectId.startsWith(`${issue}:comment:`),
    );
    const same = comments.find(
      (e) => digests.get(e.id) === c.textDigest && e.sourceUpdatedAt === c.sourceUpdatedAt,
    );
    if (same) return { ev: same, state: 'unchanged' };
    const edited = c.sourceUpdatedAt
      ? comments.find((e) => e.sourceUpdatedAt === c.sourceUpdatedAt)
      : undefined;
    return edited ? { ev: edited, state: 'changed' } : { ev: null, state: 'removed' };
  };
  const states = (ev: EvidenceRecord, answer: string) =>
    propositions.some((p) => p.evidenceId === ev.id && onQuestion(q, p) && p.object === answer);

  const inForce = ruling.kind !== 'exception' || now.toISOString().slice(0, 10) <= (ruling.expiresAt ?? '');
  if (!inForce) reasons.push(`the exception expired on ${ruling.expiresAt}`);
  if (notice === 'missing' || notice === 'tampered') {
    reasons.push(
      notice === 'missing'
        ? 'the ruling notice is no longer on the issue, so it supersedes nothing'
        : 'the ruling notice was edited; an edited notice is ordinary text and supersedes nothing',
    );
  }

  const located = new Map<ClaimRef, { ev: EvidenceRecord | null; state: SourceCheck['state'] }>();
  const excused = new Set<string>();
  const checks: SourceCheck[] = [];
  for (const [role, c] of [
    ['ruled', ruling.ruled] as const,
    ...ruling.overruled.map((o) => ['overruled', o] as const),
  ]) {
    const { ev, state } = locate(c);
    located.set(c, { ev, state });
    // A living source that is no longer linked cannot be told apart from one
    // that was corrected: unknown, never "corrected".
    const statesClaim =
      state === 'unreadable' || (state === 'removed' && c.living && c.sourceKind !== 'requirement')
        ? null
        : ev
          ? states(ev, c.answer)
          : false;
    let isExcused = false;
    if (role === 'overruled' && ev && notice === 'authentic' && inForce) {
      isExcused =
        ruling.kind === 'exception' ? c.living || state === 'unchanged' : !c.living && state === 'unchanged';
      if (isExcused) excused.add(ev.id);
    }
    checks.push({
      role,
      statement: c.statement,
      label: sourceLabel(c),
      sourceObjectId: c.sourceObjectId,
      living: c.living,
      before: c.textDigest,
      after: ev ? digests.get(ev.id)! : null,
      state,
      statesClaim,
      excused: isExcused,
    });
  }

  // 3. Apply the ruling (it can only take named claims off the record), then
  //    judge every remaining pair of claims on the question with the engine.
  const remaining = propositions.filter(
    (p) => !(excused.has(p.evidenceId) && onQuestion(q, p) && p.object !== ruling.ruled.answer),
  );
  const pendingLiving = new Set(
    ruling.overruled
      .filter((o) => o.living)
      .map((o) => located.get(o)!.ev?.id)
      .filter((id): id is string => !!id),
  );
  const byId = new Map(records.map((e) => [e.id, e]));
  const conflicts: RemainingConflict[] = [];
  const seen = new Set<string>();
  let unknownPairs = 0;
  const memo = newVerificationMemo();
  for (const c of generateCandidates(remaining)) {
    if (!onQuestion(q, c.a) || !onQuestion(q, c.b)) continue;
    const key = [c.a.evidenceId, c.b.evidenceId, c.a.originalText, c.b.originalText].sort().join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    const { status } = verifyCandidate(c.a, c.b, byId, now, memo);
    if (status === 'STALE_EVIDENCE' || status === 'ACCESS_RESTRICTED') unknownPairs++;
    if (status !== 'VERIFIED_CONTRADICTION' && status !== 'POTENTIAL_CONTRADICTION') continue;
    const pendingSide = (p: typeof c.a) =>
      pendingLiving.has(p.evidenceId) && p.object !== ruling.ruled.answer;
    const settledSide = (p: typeof c.a) => p.object === ruling.ruled.answer || pendingSide(p);
    conflicts.push({
      status,
      claims: [c.a.originalText, c.b.originalText],
      evidenceIds: [c.a.evidenceId, c.b.evidenceId],
      orderPending: (pendingSide(c.a) || pendingSide(c.b)) && settledSide(c.a) && settledSide(c.b),
    });
  }

  // 4. Verdict.
  const wasSettled = SETTLED.includes(input.previous);
  const real = conflicts.filter((c) => !c.orderPending);
  const ruled = checks[0]!;
  const unknown = checks.filter((c) => c.statesClaim === null);
  let verdict: ResolutionVerdict;
  let mode: ResolutionMode | null = null;
  if (real.length) {
    verdict = wasSettled ? 'REOPENED' : 'STILL_CONFLICTING';
    // One sentence per disputed pair of claims; the same pair stated in two
    // sources stays two conflicts but reads once.
    const said = new Set<string>();
    for (const c of real) {
      const [x, y] = [...c.claims].sort();
      if (said.has(`${x}|${y}`)) continue;
      said.add(`${x}|${y}`);
      reasons.push(`still disputed: "${c.claims[0]}" vs "${c.claims[1]}"`);
    }
  } else if (unknown.length || unknownPairs) {
    verdict = 'CANNOT_CONFIRM';
    for (const c of unknown) {
      reasons.push(
        c.state === 'unreadable'
          ? `the ${c.label} cannot be read; unreadable is never counted as resolved`
          : `the ${c.label} is no longer linked; whether it was corrected cannot be confirmed`,
      );
    }
    if (unknownPairs) reasons.push('a claim on the question rests on stale or restricted evidence');
  } else if (!ruled.statesClaim) {
    verdict = wasSettled ? 'REOPENED' : 'CANNOT_CONFIRM';
    reasons.push(`the ruled decision is no longer stated in its source (${ruled.label})`);
  } else if (conflicts.length) {
    // Once resolved, an overruled claim stated again is a regression, not an
    // outstanding order: the correction was made and then undone, or the
    // exception that excused it ran out.
    const regressed = input.previous === 'RESOLVED';
    verdict = regressed ? 'REOPENED' : 'ORDER_PENDING';
    for (const c of checks.filter((x) => x.role === 'overruled' && x.living && x.statesClaim)) {
      reasons.push(
        regressed
          ? `the ${c.label} states "${c.statement}" again after the conflict was resolved`
          : `the ${c.label} still states "${c.statement}"; its correction is ordered, not done`,
      );
    }
  } else {
    verdict = 'RESOLVED';
    const overruled = checks.filter((c) => c.role === 'overruled');
    mode =
      ruling.kind === 'exception' && overruled.some((c) => c.excused)
        ? 'exception_in_force'
        : overruled.some((c) => c.living && c.statesClaim === false)
          ? 'source_corrected'
          : overruled.some((c) => c.excused)
            ? 'superseded_by_ruling'
            : 'source_corrected';
    reasons.push(
      `no claim on the question opposes the ruled decision, which is still stated in the ${ruled.label}`,
    );
    if (mode === 'exception_in_force') reasons.push(`the exception is in force until ${ruling.expiresAt}`);
    const superseded = overruled.filter((c) => c.excused && !c.living).length;
    if (superseded && mode !== 'exception_in_force') {
      reasons.push(`${superseded} overruled comment(s) superseded by the authenticated ruling notice`);
    }
  }

  const body = {
    proposalId: input.proposalId,
    rulingId: ruling.id,
    tenantId: ruling.tenantId,
    issueKey: ruling.issueKey,
    findingId: ruling.findingId,
    verdict,
    mode,
    reasons,
    conflicts,
    sources: checks,
    notice,
    previousVerdict: input.previous,
    writeReadBack: input.writeReadBack ?? null,
    heardAt: now.toISOString(),
  };
  return { ...body, digest: await digestPayload(body) };
}

/** Re-derive a certificate's seal; false means it was altered after it was issued. */
export async function certificateIntact(cert: ResolutionCertificate): Promise<boolean> {
  const { digest, ...body } = cert;
  return (await digestPayload(body)) === digest;
}
