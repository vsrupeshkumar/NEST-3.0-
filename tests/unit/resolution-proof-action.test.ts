/**
 * contextcourt-get-resolution-proof: read-only, and "resolved" only for a
 * RESOLVED, intact certificate that is not due for a new hearing.
 */
import { describe, expect, it, vi } from 'vitest';

const shared = vi.hoisted(() => ({ kvs: null as unknown }));
vi.mock('@forge/kvs', () => ({
  kvs: new Proxy({}, { get: (_t, k) => (shared.kvs as Record<string | symbol, any>)[k].bind(shared.kvs) }),
}));

import { FakeKvs } from '../helpers/fakeKvs';
import { investigateIssueCore } from '../../src/resolvers';
import { getResolutionProofAction } from '../../src/rovo/actions';
import { decideProposal } from '../../src/core/execution';
import { KvsProposalRepository } from '../../src/storage/proposalStore';
import { MemorySite } from '../../src/resolution/memorySite';
import { ResolutionService } from '../../src/resolution/service';

const CLOUD = '11111111-2222-3333-4444-555555555555';
const RULE = 'Refunds over $500 require finance approval.';
const DEVIATION = 'Refunds over $500 do not require finance approval.';
const ctx = (accountId = 'owner-1') => ({ context: { cloudId: CLOUD, accountId } });

describe('get-resolution-proof action', () => {
  it('validates input and reports no rulings honestly', async () => {
    shared.kvs = new FakeKvs();
    expect((await getResolutionProofAction({ payload: {}, context: {} })).status).toBe('UNAUTHENTICATED');
    expect((await getResolutionProofAction({ payload: { issueKey: 'x' }, context: ctx() })).status).toBe(
      'INVALID_INPUT',
    );
    const none = (await getResolutionProofAction({ payload: { issueKey: 'PAY-9' }, context: ctx() })) as any;
    expect(none.rulings).toEqual([]);
    expect(none.note).toMatch(/No ruling/);
  });

  it('reports RESOLVED only after a proven correction, and not while due', async () => {
    const kvs = new FakeKvs();
    shared.kvs = kvs;
    const site = new MemorySite(() => new Date());
    site.addPage({
      id: '9001',
      title: 'Policy',
      text: `Decision. ${RULE}`,
      updatedAt: '2026-10-01T00:00:00Z',
    });
    site.addIssue({
      key: 'PAY-1',
      summary: 'Refunds',
      description: `Build it. ${DEVIATION}`,
      pages: ['9001'],
    });
    const analysis = (await investigateIssueCore(CLOUD, 'owner-1', 'PAY-1', {
      jiraFetcher: site.jira,
      confluenceFetcher: site.confluence,
      kvs: kvs as never,
    })) as any;
    const finding = analysis.findings.find((f: any) => f.supportingEvidenceIds.includes('ev_conf-9001'));
    const svc = new ResolutionService({ kvs: kvs as never, jira: site.jira, confluence: site.confluence });
    const opts = (await svc.options(CLOUD, 'owner-1', finding.findingId)) as any;
    const prepared = (await svc.prepare(CLOUD, 'owner-1', {
      caseId: analysis.caseId,
      findingId: finding.findingId,
      upheldSide: opts.options.recommendation.recommended,
      kind: 'uphold',
      action: 'correct_requirement',
      rationale: 'The decision page is the policy of record.',
    })) as any;
    const id = prepared.proposal.id;

    const pending = (await getResolutionProofAction({
      payload: { issueKey: 'PAY-1' },
      context: ctx(),
    })) as any;
    expect(pending.rulings[0]).toMatchObject({
      state: 'PENDING_APPROVAL',
      verdict: 'NOT_HEARD',
      resolved: false,
    });

    const repo = new KvsProposalRepository(kvs as never);
    await repo.put(
      decideProposal({
        proposal: (await repo.get(CLOUD, id))!,
        decision: 'approve',
        approverUserId: 'approver-2',
        now: new Date(),
      }),
    );
    expect((await svc.execute(CLOUD, 'approver-2', id)).status).toBe('OK');

    const done = (await getResolutionProofAction({ payload: { issueKey: 'PAY-1' }, context: ctx() })) as any;
    expect(done.rulings[0]).toMatchObject({
      verdict: 'RESOLVED',
      mode: 'source_corrected',
      writeReadBack: 'VERIFIED',
      certificateIntact: true,
      resolved: true,
    });

    // A source changed: until re-heard, it is not reported as resolved.
    await svc.markDue(CLOUD, 'PAY-1');
    const due = (await getResolutionProofAction({ payload: { issueKey: 'PAY-1' }, context: ctx() })) as any;
    expect(due.rulings[0]).toMatchObject({ verdict: 'RESOLVED', dueForRehearing: true, resolved: false });
  });
});
