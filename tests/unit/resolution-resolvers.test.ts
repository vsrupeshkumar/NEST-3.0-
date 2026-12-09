/**
 * The Forge resolver layer for rulings: tenant context is required, inputs
 * are zod-validated, and each handler reaches the real resolution service.
 */
import { describe, expect, it } from 'vitest';
import { investigateIssueCore } from '../../src/resolvers';
import { registerResolutionResolvers, resolutionService } from '../../src/resolvers/resolution';
import { decideProposal } from '../../src/core/execution';
import { KvsProposalRepository } from '../../src/storage/proposalStore';
import { MemorySite } from '../../src/resolution/memorySite';
import { FakeKvs } from '../helpers/fakeKvs';

const CLOUD = '11111111-2222-3333-4444-555555555555';
const RULE = 'Refunds over $500 require finance approval.';
const DEVIATION = 'Refunds over $500 do not require finance approval.';

type Handler = (ctx: unknown) => Promise<Record<string, any>>;

async function setup() {
  const site = new MemorySite(() => new Date());
  site.addPage({
    id: '9001',
    title: 'Refund policy',
    text: `Decision. ${RULE}`,
    updatedAt: '2026-10-01T00:00:00Z',
  });
  site.addIssue({ key: 'PAY-1', summary: 'Refunds', description: `Build it. ${DEVIATION}`, pages: ['9001'] });
  const kvs = new FakeKvs();
  const analysis = (await investigateIssueCore(CLOUD, 'owner-1', 'PAY-1', {
    jiraFetcher: site.jira,
    confluenceFetcher: site.confluence,
    kvs: kvs as never,
  })) as { caseId: string; findings: Array<{ findingId: string; supportingEvidenceIds: string[] }> };
  const handlers = new Map<string, Handler>();
  registerResolutionResolvers({ define: (n: string, fn: Handler) => handlers.set(n, fn) } as never, {
    jira: site.jira,
    confluence: site.confluence,
    store: kvs as never,
  });
  const call = (name: string, payload: unknown, accountId = 'owner-1') =>
    handlers.get(name)!({ payload, context: { cloudId: CLOUD, accountId } });
  const finding = analysis.findings.find((f) => f.supportingEvidenceIds.includes('ev_conf-9001'))!;
  return { kvs, site, analysis, finding, call, handlers };
}

describe('resolution resolvers', () => {
  it('registers the five ruling handlers and requires tenant context', async () => {
    const { handlers } = await setup();
    expect([...handlers.keys()].sort()).toEqual([
      'getResolution',
      'getRulingOptions',
      'listRulings',
      'prepareRuling',
      'rehearCase',
    ]);
    for (const h of handlers.values()) expect((await h({ payload: {} })).status).toBe('UNAUTHENTICATED');
  });

  it('validates every input before touching storage', async () => {
    const { call } = await setup();
    expect((await call('getRulingOptions', { findingId: 'bad id!' })).status).toBe('INVALID_INPUT');
    expect((await call('prepareRuling', { findingId: 'f', caseId: 'c' })).status).toBe('INVALID_INPUT');
    expect((await call('listRulings', { issueKey: 'nope' })).status).toBe('INVALID_INPUT');
    expect((await call('rehearCase', { proposalId: 'x' })).status).toBe('INVALID_INPUT');
    expect((await call('getResolution', { proposalId: 'x' })).status).toBe('INVALID_INPUT');
    expect((await call('getResolution', { proposalId: 'prop_missing' })).status).toBe('NOT_FOUND');
  });

  it('rules, lists, applies through the service and re-hears on demand', async () => {
    const { kvs, site, analysis, finding, call } = await setup();
    const opts = await call('getRulingOptions', { findingId: finding.findingId });
    expect(opts.status).toBe('OK');
    const upheld = opts.options.recommendation.recommended as 0 | 1;

    const prepared = await call('prepareRuling', {
      caseId: analysis.caseId,
      findingId: finding.findingId,
      upheldSide: upheld,
      kind: 'uphold',
      action: 'record_ruling',
      rationale: 'The decision page is the policy of record.',
    });
    expect(prepared.status).toBe('OK');
    const id = prepared.proposal.id as string;

    const listed = await call('listRulings', { issueKey: 'PAY-1' });
    expect(listed.rulings.map((r: any) => r.proposal.id)).toEqual([id]);

    // Not applied yet: nothing to re-hear.
    expect((await call('rehearCase', { proposalId: id })).status).not.toBe('OK');

    const repo = new KvsProposalRepository(kvs as never);
    const p = (await repo.get(CLOUD, id))!;
    await repo.put(
      decideProposal({ proposal: p, decision: 'approve', approverUserId: 'approver-2', now: new Date() }),
    );
    const applied = await resolutionService({
      jira: site.jira,
      confluence: site.confluence,
      store: kvs as never,
    }).execute(CLOUD, 'approver-2', id);
    expect(applied.status).toBe('OK');

    const again = await call('rehearCase', { proposalId: id }, 'approver-2');
    expect(again.status).toBe('OK');
    // The ruling is on record, but the requirement still states the overruled
    // claim: posting a notice is not proof the conflict is resolved.
    expect(applied.status === 'OK' && applied.certificate!.verdict).toBe('ORDER_PENDING');
    expect(again.certificate.verdict).toBe('ORDER_PENDING');

    const got = await call('getResolution', { proposalId: id });
    expect(got.status).toBe('OK');
    expect(got.record.history.map((c: any) => c.verdict)).toEqual(['ORDER_PENDING', 'ORDER_PENDING']);
  });
});
