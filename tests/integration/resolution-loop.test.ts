/**
 * The whole loop on the real code path (0.10.0): analysis → ruling → second
 * person approves → fresh read → correct the requirement + notice → write
 * read-back → re-hearing → a teammate re-asserts the old claim → REOPENED.
 * Plus: stale approvals write nothing, and nobody approves their own ruling.
 */
import { describe, expect, it } from 'vitest';
import { investigateIssueCore } from '../../src/resolvers';
import { decideProposal } from '../../src/core/execution';
import { KvsProposalRepository } from '../../src/storage/proposalStore';
import { MemorySite } from '../../src/resolution/memorySite';
import { ResolutionService } from '../../src/resolution/service';
import { handleContextChange } from '../../src/events';
import { FakeKvs } from '../helpers/fakeKvs';

const CLOUD = '11111111-2222-3333-4444-555555555555';
const RULE = 'Refunds over $500 require finance approval.';
const DEVIATION = 'Refunds over $500 do not require finance approval.';

async function setup() {
  let t = Date.parse('2026-12-08T10:00:00Z');
  const clock = () => new Date((t += 60_000));
  const site = new MemorySite(clock);
  site.addPage({
    id: '9001',
    title: 'Refund policy decision',
    text: `Decision. ${RULE}`,
    updatedAt: '2026-10-01T00:00:00Z',
  });
  site.addIssue({
    key: 'PAY-1',
    summary: 'Refund flow',
    description: `Build the refund flow. ${DEVIATION}`,
    pages: ['9001'],
  });
  site.addComment('PAY-1', `Agreed, ${DEVIATION.toLowerCase()}`, 'Ann');
  const kvs = new FakeKvs();
  const analysis = (await investigateIssueCore(CLOUD, 'owner-1', 'PAY-1', {
    jiraFetcher: site.jira,
    confluenceFetcher: site.confluence,
    kvs: kvs as never,
  })) as {
    status: string;
    caseId: string;
    findings: Array<{
      findingId: string;
      supportingEvidenceIds: string[];
      competingClaims: Array<{ evidenceId: string }>;
    }>;
  };
  const svc = new ResolutionService({
    kvs: kvs as never,
    jira: site.jira,
    confluence: site.confluence,
    clock,
  });
  const finding = analysis.findings.find(
    (f) => f.supportingEvidenceIds.includes('ev_PAY-1') && f.supportingEvidenceIds.includes('ev_conf-9001'),
  )!;
  const pageSide = finding.competingClaims.findIndex((c) => c.evidenceId === 'ev_conf-9001') as 0 | 1;
  const repo = new KvsProposalRepository(kvs as never);
  const approve = async (id: string, approver = 'approver-2') => {
    const p = (await repo.get(CLOUD, id))!;
    await repo.put(
      decideProposal({ proposal: p, decision: 'approve', approverUserId: approver, now: clock() }),
    );
  };
  return { site, svc, analysis, finding, pageSide, approve, clock, kvs };
}

describe('closed-loop resolution', () => {
  it('detect → rule → approve → correct → read back → re-hear → reopen', async () => {
    const { site, svc, analysis, finding, pageSide, approve, kvs } = await setup();
    expect(analysis.status).toBe('VERIFIED_CONTRADICTION');

    const opts = await svc.options(CLOUD, 'owner-1', finding.findingId);
    expect(opts.status).toBe('OK');
    if (opts.status !== 'OK') return;
    expect(opts.options.recommendation.recommended).toBe(pageSide);
    expect(opts.options.recommendation.basis).toBe('source_authority');

    const prepared = await svc.prepare(CLOUD, 'owner-1', {
      caseId: analysis.caseId,
      findingId: finding.findingId,
      upheldSide: pageSide,
      kind: 'uphold',
      action: 'correct_requirement',
      rationale: 'The decision page is the policy of record.',
    });
    expect(prepared.status).toBe('OK');
    if (prepared.status !== 'OK') return;
    const id = prepared.proposal.id;
    expect(prepared.proposal.state).toBe('PENDING_APPROVAL');

    // Nobody approves their own ruling.
    const repo = new KvsProposalRepository((svc as any).deps.kvs);
    expect(() =>
      decideProposal({
        proposal: prepared.proposal,
        decision: 'approve',
        approverUserId: 'owner-1',
        now: new Date(),
      }),
    ).toThrow(/self|own/i);

    await approve(id);
    expect((await repo.get(CLOUD, id))!.binding!.evidenceFingerprint).toBe(
      prepared.proposal.evidenceFingerprint,
    );
    // Only the approver on record may execute.
    const wrong = await svc.execute(CLOUD, 'someone-else', id);
    expect(wrong.status).toBe('FORBIDDEN');
    expect((await repo.get(CLOUD, id))!.state).toBe('APPROVED');

    const r = await svc.execute(CLOUD, 'approver-2', id);
    expect(r.status).toBe('OK');
    if (r.status !== 'OK') return;
    expect(r.outcome.state).toBe('EXECUTED');
    expect(site.issues.get('PAY-1')!.description).toContain(RULE);
    expect(site.issues.get('PAY-1')!.description).not.toContain(DEVIATION);
    expect(r.proposal.verification!.outcome).toBe('VERIFIED');
    expect(r.certificate).toMatchObject({
      verdict: 'RESOLVED',
      mode: 'source_corrected',
      notice: 'authentic',
    });

    // A teammate re-asserts the overruled claim; the trigger marks it due.
    site.addComment('PAY-1', DEVIATION, 'Bob');
    await handleContextChange(
      {
        eventType: 'avi:jira:commented:issue',
        issue: { key: 'PAY-1' },
        comment: { author: { accountId: 'bob' } },
      },
      { cloudId: CLOUD },
      kvs as never,
    );
    expect((await svc.get(CLOUD, r.proposal.id))!.record!.due).toBe(true);
    expect(await svc.markDue(CLOUD, 'PAY-1')).toBe(0); // already due: not double-counted
    const [entry] = await svc.forIssue(CLOUD, 'owner-1', 'PAY-1', true);
    expect(entry!.record!.history.map((c) => c.verdict)).toEqual(['RESOLVED', 'REOPENED']);
    expect(entry!.record!.due).toBe(false);
    expect(entry!.proposal.resolution!.verdict).toBe('REOPENED');
  });

  it('a stale approval writes nothing', async () => {
    const { site, svc, analysis, finding, pageSide, approve } = await setup();
    const prepared = await svc.prepare(CLOUD, 'owner-1', {
      caseId: analysis.caseId,
      findingId: finding.findingId,
      upheldSide: pageSide,
      kind: 'uphold',
      action: 'record_ruling',
      rationale: 'Policy of record.',
    });
    if (prepared.status !== 'OK') throw new Error(prepared.error);
    await approve(prepared.proposal.id);
    site.addComment(
      'PAY-1',
      'Finance said refunds over $500 do not require finance approval any more.',
      'Cy',
    );
    const writes = site.writes.length;
    const r = await svc.execute(CLOUD, 'approver-2', prepared.proposal.id);
    if (r.status !== 'OK') throw new Error('expected OK');
    expect(r.outcome).toMatchObject({ state: 'EXECUTION_FAILED', code: 'EVIDENCE_CHANGED' });
    expect(r.proposal.staleEvidence!.changes[0]).toMatch(/new claim/);
    expect(site.writes.length).toBe(writes);
  });

  it('an unreadable decision page refuses the write', async () => {
    const { site, svc, analysis, finding, pageSide, approve } = await setup();
    const prepared = await svc.prepare(CLOUD, 'owner-1', {
      caseId: analysis.caseId,
      findingId: finding.findingId,
      upheldSide: pageSide,
      kind: 'uphold',
      action: 'record_ruling',
      rationale: 'Policy of record.',
    });
    if (prepared.status !== 'OK') throw new Error(prepared.error);
    await approve(prepared.proposal.id);
    site.pages.get('9001')!.restricted = true;
    const r = await svc.execute(CLOUD, 'approver-2', prepared.proposal.id);
    expect(r.status === 'OK' && r.outcome.code).toBe('EVIDENCE_CHANGED');
  });

  it('rejects invalid rulings and unknown findings', async () => {
    const { svc, analysis, finding, pageSide } = await setup();
    expect((await svc.options(CLOUD, 'u', 'nope')).status).toBe('NOT_FOUND');
    const bad = await svc.prepare(CLOUD, 'owner-1', {
      caseId: analysis.caseId,
      findingId: finding.findingId,
      upheldSide: (1 - pageSide) as 0 | 1,
      kind: 'uphold',
      action: 'correct_requirement',
      rationale: 'x',
    });
    expect(bad.status).toBe('INVALID');
    expect((await svc.rehear(CLOUD, 'u', 'prop_missing')).status).toBe('NOT_FOUND');
  });
});
