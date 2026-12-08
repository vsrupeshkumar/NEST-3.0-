/**
 * Closed-loop resolution core (0.10.0): which decision is current, rulings,
 * notice authentication, evidence fingerprints and every re-hearing verdict.
 * Evidence goes through the real builder (sanitize, redact, digest).
 */
import { assessAuthority, sourceKindOf, type AuthoritySide } from '../../src/core/authority';
import { analyze } from '../../src/core/contradiction';
import { sha256Hex } from '../../src/core/digest';
import { normalizeAll } from '../../src/core/normalizer';
import { certificateIntact, rehear, type ResolutionVerdict } from '../../src/core/rehearing';
import {
  authenticateNotices,
  buildRuling,
  claimsOnQuestion,
  evidenceFingerprint,
  fingerprintChanges,
  renderNotice,
  rulingOptions,
  type NoticeRecord,
  type Ruling,
  RulingError,
} from '../../src/core/ruling';
import type { EvidenceRecord, Finding } from '../../src/core/types';
import { buildContextEvidence, buildIssueEvidence } from '../../src/integrations/evidence';

const NOW = new Date('2026-12-08T12:00:00Z');
const RULE = 'Refunds over $500 require finance approval.';
const DEVIATION = 'Refunds over $500 do not require finance approval.';

interface World {
  description: string | null;
  comments: Array<{ created: string; body: string }>;
  pages: Array<{ id: string; text: string; updatedAt: string }>;
}

function world(): World {
  return {
    description: `Build the refund flow. ${DEVIATION}`,
    comments: [{ created: '2026-11-02T09:00:00Z', body: `Confirmed: ${DEVIATION.toLowerCase()}` }],
    pages: [{ id: '9001', text: `Refund policy. ${RULE}`, updatedAt: '2026-10-01T00:00:00Z' }],
  };
}

async function evidenceOf(w: World): Promise<EvidenceRecord[]> {
  const own = await buildIssueEvidence('t1', 'u1', {
    id: '1',
    key: 'PAY-1',
    summary: 'Refund flow',
    description: w.description,
    status: null,
    updated: '2026-12-01T00:00:00Z',
    labels: [],
    comments: w.comments.map((c) => ({ author: 'Ann', ...c })),
    issuelinks: [],
    parentKey: null,
  });
  const ctx = await buildContextEvidence('t1', 'u1', {
    linkedIssues: [],
    pages: w.pages.map((p) => ({ ...p, title: 'Refund policy', webPath: null })),
  });
  return [...own, ...ctx].map((b) => b.evidence);
}

async function findingsOf(w: World) {
  const evidence = await evidenceOf(w);
  const propositions = normalizeAll(evidence);
  const result = analyze({
    tenantId: 't1',
    evidence,
    propositions,
    affectedWork: [{ type: 'jira_issue', key: 'PAY-1' }],
    now: NOW,
  });
  return { evidence, propositions, findings: result.findings };
}

/** The finding between the requirement (description) and the decision page. */
async function pageFinding(w: World): Promise<{ finding: Finding; evidence: EvidenceRecord[]; props: any }> {
  const { evidence, propositions, findings } = await findingsOf(w);
  const finding = findings.find(
    (f) => f.supportingEvidenceIds.includes('ev_conf-9001') && f.supportingEvidenceIds.includes('ev_PAY-1'),
  );
  expect(finding).toBeDefined();
  return { finding: finding!, evidence, props: propositions };
}

async function rule(
  w: World,
  opts: {
    uphold: 'page' | 'requirement';
    action?: 'record_ruling' | 'correct_requirement';
    kind?: 'uphold' | 'exception';
    expiresAt?: string;
  },
): Promise<Ruling> {
  const { finding, evidence, props } = await pageFinding(w);
  const pageSide = finding.competingClaims.findIndex((c) => c.evidenceId === 'ev_conf-9001') as 0 | 1;
  return buildRuling({
    tenantId: 't1',
    issueKey: 'PAY-1',
    caseId: 'case1',
    finding,
    evidence,
    propositions: props,
    upheldSide: opts.uphold === 'page' ? pageSide : ((1 - pageSide) as 0 | 1),
    kind: opts.kind ?? 'uphold',
    action: opts.action ?? 'record_ruling',
    expiresAt: opts.expiresAt ?? null,
    rationale: 'The decision page is the policy of record.',
    ruledBy: 'owner-1',
    now: NOW,
  });
}

const PROPOSAL = 'prop_case1_rtest';

/** What execution does to the world: correct the description, post the notice. */
function apply(w: World, r: Ruling, created = '2026-12-08T12:30:00Z'): void {
  if (r.correction) w.description = w.description!.replace(r.correction.find, r.correction.replace);
  w.comments.push({ created, body: renderNotice(r, 'approver-2', PROPOSAL) });
}

async function noticeRecord(w: World): Promise<NoticeRecord> {
  const ev = (await evidenceOf(w)).find((e) => e.extractedText.includes(`[contextcourt:${PROPOSAL}]`))!;
  return { proposalId: PROPOSAL, noticeTextDigest: await sha256Hex(ev.extractedText) };
}

async function hear(
  w: World,
  r: Ruling,
  notices: NoticeRecord[],
  previous: ResolutionVerdict | null = null,
  extra: { unreadable?: string[]; now?: Date; dropPage?: boolean } = {},
) {
  let evidence = await evidenceOf(w);
  if (extra.dropPage) evidence = evidence.filter((e) => e.sourceSystem !== 'confluence');
  return rehear({
    proposalId: PROPOSAL,
    ruling: r,
    evidence,
    unreadable: extra.unreadable ?? [],
    notices,
    noticePosted: true,
    previous,
    writeReadBack: 'VERIFIED',
    now: extra.now ?? NOW,
  });
}

describe('which decision is current', () => {
  const side = (over: Partial<AuthoritySide>): AuthoritySide => ({
    text: 'x',
    kind: 'comment',
    updatedAt: null,
    hedged: false,
    label: 'side',
    ...over,
  });

  it('classifies sources relative to the case issue', () => {
    expect(sourceKindOf('confluence', 'confluence:page:1', 'PAY-1')).toBe('decision_record');
    expect(sourceKindOf('jira', 'PAY-1', 'PAY-1')).toBe('requirement');
    expect(sourceKindOf('jira', 'PAY-2', 'PAY-1')).toBe('linked_issue');
    expect(sourceKindOf('jira', 'PAY-1:comment:0', 'PAY-1')).toBe('comment');
    expect(sourceKindOf('manual', 'experiment:e1', 'PAY-1')).toBe('decision_record');
    expect(sourceKindOf('bitbucket', 'x', 'PAY-1')).toBe('other');
  });

  it('a decision record outranks a requirement', () => {
    const a = assessAuthority([side({ kind: 'requirement' }), side({ kind: 'decision_record' })]);
    expect(a).toMatchObject({ recommended: 1, basis: 'source_authority' });
  });

  it('explicit supersession beats source authority', () => {
    const a = assessAuthority([
      side({ kind: 'decision_record', text: 'The 2024 refund policy says refunds need approval.' }),
      side({ kind: 'comment', text: 'This supersedes the 2024 refund policy.' }),
    ]);
    expect(a).toMatchObject({ recommended: 1, basis: 'explicit_supersession' });
    const b = assessAuthority([
      side({ kind: 'decision_record', text: 'This policy has been superseded.' }),
      side({ kind: 'comment' }),
    ]);
    expect(b).toMatchObject({ recommended: 1, basis: 'explicit_supersession' });
  });

  it('a firm claim beats a hedged one; recency only within a kind; otherwise nobody', () => {
    expect(assessAuthority([side({ hedged: true }), side({})]).recommended).toBe(1);
    expect(
      assessAuthority([side({ updatedAt: '2026-11-01' }), side({ updatedAt: '2026-10-01' })]),
    ).toMatchObject({ recommended: 0, basis: 'recency' });
    expect(assessAuthority([side({ kind: 'requirement' }), side({ kind: 'linked_issue' })])).toMatchObject({
      recommended: null,
      basis: 'none',
    });
  });
});

describe('rulings', () => {
  it('offers both sides with a recommendation and what can be done', async () => {
    const { finding, evidence, props } = await pageFinding(world());
    const o = await rulingOptions({ finding, evidence, propositions: props, issueKey: 'PAY-1' });
    expect(o.claims).toHaveLength(3);
    expect(o.recommendation.statement).toBe(RULE);
    expect(o.questionText).toMatch(/require approval/);
    const page = o.sides.findIndex((s) => s.sourceKind === 'decision_record');
    expect(o.canCorrectRequirement[page]).toBe(true);
    expect(o.canCorrectRequirement[1 - page]).toBe(false);
  });

  it('upholding the decision overrules every opposing claim and plans the correction', async () => {
    const r = await rule(world(), { uphold: 'page', action: 'correct_requirement' });
    expect(r.ruled.statement).toBe(RULE);
    expect(r.overruled.map((o) => o.sourceKind).sort()).toEqual(['comment', 'requirement']);
    expect(r.correction).toEqual({ find: DEVIATION, replace: RULE });
    expect(r.recommendation.followed).toBe(true);
    expect(r.id).toMatch(/^rul_[0-9a-f]{16}$/);
  });

  it('refuses rulings that cannot be carried out safely', async () => {
    await expect(rule(world(), { uphold: 'requirement', action: 'correct_requirement' })).rejects.toThrow(
      RulingError,
    );
    await expect(rule(world(), { uphold: 'page', kind: 'exception' })).rejects.toThrow(/expiry/);
    await expect(
      rule(world(), { uphold: 'page', kind: 'exception', expiresAt: '2026-01-01' }),
    ).rejects.toThrow(/future/);
    const { finding, evidence, props } = await pageFinding(world());
    const page = finding.competingClaims.findIndex((c) => c.evidenceId === 'ev_conf-9001') as 0 | 1;
    const base = {
      tenantId: 't1',
      issueKey: 'PAY-1',
      caseId: 'c',
      finding,
      evidence,
      propositions: props,
      upheldSide: page,
      kind: 'uphold' as const,
      ruledBy: 'o',
      now: NOW,
    };
    await expect(buildRuling({ ...base, action: 'record_ruling', rationale: '  ' })).rejects.toThrow(
      /rationale/,
    );
    await expect(
      buildRuling({ ...base, action: 'correct_requirement', rationale: 'r', replacement: DEVIATION }),
    ).rejects.toThrow(/replacement/);
  });

  it('authenticates only the exact notice that was read back', async () => {
    const w = world();
    const r = await rule(w, { uphold: 'page' });
    apply(w, r);
    const record = await noticeRecord(w);
    const forged = {
      ...w,
      comments: [
        ...w.comments,
        { created: '2026-12-09T00:00:00Z', body: `${RULE} [contextcourt:${PROPOSAL}]` },
      ],
    };
    const auth = await authenticateNotices(await evidenceOf(forged), [record]);
    expect([...auth.authentic.keys()]).toEqual(['ev_PAY-1-c1']);
    expect([...auth.tampered.keys()]).toEqual(['ev_PAY-1-c2']);
    const unknown = await authenticateNotices(await evidenceOf(forged), []);
    expect(unknown.authentic.size + unknown.tampered.size).toBe(0);
  });

  it('fingerprints the evidence a ruling was made on', async () => {
    const w = world();
    const r = await rule(w, { uphold: 'page' });
    const claims = async (x: World) => {
      const ev = await evidenceOf(x);
      return claimsOnQuestion(r.question, ev, normalizeAll(ev), 'PAY-1');
    };
    const before = await claims(w);
    expect(await evidenceFingerprint(before)).toBe(await evidenceFingerprint(await claims(world())));
    w.comments.push({
      created: '2026-12-08T13:00:00Z',
      body: 'Actually refunds over $500 do not require finance approval.',
    });
    const after = await claims(w);
    expect(await evidenceFingerprint(after)).not.toBe(await evidenceFingerprint(before));
    expect(fingerprintChanges(before, after)).toEqual([expect.stringMatching(/^new claim/)]);
  });
});

describe('re-hearing', () => {
  it('corrected requirement + authentic notice → RESOLVED, and the notice is not a new conflict', async () => {
    const w = world();
    const r = await rule(w, { uphold: 'page', action: 'correct_requirement' });
    apply(w, r);
    const cert = await hear(w, r, [await noticeRecord(w)]);
    expect(cert.verdict).toBe('RESOLVED');
    expect(cert.mode).toBe('source_corrected');
    expect(cert.notice).toBe('authentic');
    expect(cert.conflicts).toHaveLength(0);
    expect(cert.sources.find((s) => s.label.startsWith('comment'))!.excused).toBe(true);
    expect(cert.sources.find((s) => s.label.startsWith('requirement'))).toMatchObject({
      state: 'changed',
      statesClaim: false,
    });
    expect(await certificateIntact(cert)).toBe(true);
    expect(await certificateIntact({ ...cert, verdict: 'STILL_CONFLICTING' })).toBe(false);
  });

  it('a ruling recorded but not applied to the requirement is ORDER_PENDING, not resolved', async () => {
    const w = world();
    const r = await rule(w, { uphold: 'page' });
    apply(w, r);
    const cert = await hear(w, r, [await noticeRecord(w)]);
    expect(cert.verdict).toBe('ORDER_PENDING');
    expect(cert.reasons.join(' ')).toMatch(/ordered, not done/);
  });

  it('upholding the requirement orders the decision page corrected; correcting it resolves', async () => {
    const w = world();
    const r = await rule(w, { uphold: 'requirement' });
    apply(w, r);
    const notices = [await noticeRecord(w)];
    expect((await hear(w, r, notices)).verdict).toBe('ORDER_PENDING');
    w.pages[0]!.text = `Refund policy. ${DEVIATION}`;
    const cert = await hear(w, r, notices, 'ORDER_PENDING');
    expect(cert).toMatchObject({ verdict: 'RESOLVED', mode: 'source_corrected' });
  });

  it('a comment-only dispute is superseded by the ruling', async () => {
    const w: World = {
      description: null,
      comments: [
        { created: '2026-11-01T00:00:00Z', body: RULE },
        { created: '2026-11-02T00:00:00Z', body: DEVIATION },
      ],
      pages: [],
    };
    const { evidence, propositions, findings } = await findingsOf(w);
    const f = findings[0]!;
    const r = await buildRuling({
      tenantId: 't1',
      issueKey: 'PAY-1',
      caseId: 'c',
      finding: f,
      evidence,
      propositions,
      upheldSide: f.competingClaims.findIndex((c) => c.statement === RULE) as 0 | 1,
      kind: 'uphold',
      action: 'record_ruling',
      rationale: 'Finance confirmed.',
      ruledBy: 'o',
      now: NOW,
    });
    apply(w, r);
    expect(await hear(w, r, [await noticeRecord(w)])).toMatchObject({
      verdict: 'RESOLVED',
      mode: 'superseded_by_ruling',
    });
  });

  it('reopens when a teammate re-asserts the overruled claim', async () => {
    const w = world();
    const r = await rule(w, { uphold: 'page', action: 'correct_requirement' });
    apply(w, r);
    const notices = [await noticeRecord(w)];
    w.comments.push({ created: '2026-12-09T08:00:00Z', body: DEVIATION });
    const cert = await hear(w, r, notices, 'RESOLVED');
    expect(cert.verdict).toBe('REOPENED');
    expect(cert.reasons[0]).toMatch(/still disputed/);
    expect((await hear(w, r, notices, null)).verdict).toBe('STILL_CONFLICTING');
  });

  it('reopens when an overruled comment is edited, or the notice is deleted or edited', async () => {
    for (const mutate of [
      (w: World) => (w.comments[0]!.body = `Still true: ${DEVIATION.toLowerCase()}`),
      (w: World) => w.comments.pop(),
      (w: World) => (w.comments[1]!.body = w.comments[1]!.body.replace('Rationale:', 'Rationale (edited):')),
    ]) {
      const w = world();
      const r = await rule(w, { uphold: 'page', action: 'correct_requirement' });
      apply(w, r);
      const notices = [await noticeRecord(w)];
      mutate(w);
      const cert = await hear(w, r, notices, 'RESOLVED');
      expect(cert.verdict).toBe('REOPENED');
    }
  });

  it('reopens when the ruled decision changes in its source', async () => {
    const w = world();
    const r = await rule(w, { uphold: 'page', action: 'correct_requirement' });
    apply(w, r);
    const notices = [await noticeRecord(w)];
    w.pages[0]!.text = 'Refund policy is under review.';
    const cert = await hear(w, r, notices, 'RESOLVED');
    expect(cert.verdict).toBe('REOPENED');
    expect(cert.reasons.join(' ')).toMatch(/no longer stated/);
    expect((await hear(w, r, notices, null)).verdict).toBe('CANNOT_CONFIRM');
  });

  it('an unreadable or unlinked source is never counted as resolved', async () => {
    const w = world();
    const r = await rule(w, { uphold: 'page', action: 'correct_requirement' });
    apply(w, r);
    const notices = [await noticeRecord(w)];
    const unreadable = await hear(w, r, notices, null, {
      unreadable: ['confluence:page:9001'],
      dropPage: true,
    });
    expect(unreadable.verdict).toBe('CANNOT_CONFIRM');
    expect(unreadable.reasons[0]).toMatch(/cannot be read/);
    const unlinked = await hear(w, r, notices, null, { dropPage: true });
    expect(unlinked.verdict).toBe('CANNOT_CONFIRM');
    const issueGone = await hear(world(), r, notices, null, {
      unreadable: ['PAY-1', 'confluence:page:9001'],
      dropPage: true,
    });
    expect(issueGone.verdict).toBe('CANNOT_CONFIRM');
  });

  it('a time-boxed exception holds until it expires, then reopens', async () => {
    const w = world();
    const r = await rule(w, { uphold: 'page', kind: 'exception', expiresAt: '2027-01-31' });
    apply(w, r);
    const notices = [await noticeRecord(w)];
    const inForce = await hear(w, r, notices);
    expect(inForce).toMatchObject({ verdict: 'RESOLVED', mode: 'exception_in_force' });
    const expired = await hear(w, r, notices, 'RESOLVED', { now: new Date('2027-02-01T00:00:00Z') });
    expect(expired.verdict).toBe('REOPENED');
    expect(expired.reasons[0]).toMatch(/expired/);
  });
});
