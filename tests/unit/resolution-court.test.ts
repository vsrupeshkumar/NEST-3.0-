/**
 * The demo court the sandbox runs: the real pipeline over an in-memory site.
 */
import { describe, expect, it } from 'vitest';
import { handleConfluenceChange, parseConfluenceEvent } from '../../src/events';
import { demoCourt, demoEvents, DEMO_ISSUE, DEMO_RULE, MemoryKvs } from '../../src/resolution/court';

const ANALYST = 'sandbox-analyst';
const REVIEWER = 'sandbox-reviewer';

async function ruled(action: 'record_ruling' | 'correct_requirement' = 'correct_requirement') {
  const court = demoCourt();
  const a = await court.analyze(ANALYST, DEMO_ISSUE);
  expect(a.result.status).toBe('VERIFIED_CONTRADICTION');
  const [finding] = await court.findings(a.caseId!);
  const opts = await court.svc.options(court.tenantId, ANALYST, finding!.findingId);
  if (opts.status !== 'OK') throw new Error(opts.error);
  const side = opts.options.recommendation.recommended!;
  expect(opts.options.sides[side]!.statement).toContain('security approval');
  const prep = await court.svc.prepare(court.tenantId, ANALYST, {
    caseId: a.caseId!,
    findingId: finding!.findingId,
    upheldSide: side,
    kind: 'uphold',
    action,
    rationale: 'Security owns export controls.',
  });
  if (prep.status !== 'OK') throw new Error(prep.error);
  return { court, id: prep.proposal.id };
}

describe('resolution court (sandbox world)', () => {
  it('MemoryKvs lists by prefix and honours FAIL_IF_EXISTS', async () => {
    const kvs = new MemoryKvs();
    await kvs.set('a:1', { v: 1 });
    await kvs.set('b:1', 2);
    expect(
      ((await (kvs.query() as any).where('key', { beginsWith: 'a:' }).getMany()) as any).results,
    ).toHaveLength(1);
    await expect(kvs.set('a:1', 3, { keyPolicy: 'FAIL_IF_EXISTS' })).rejects.toThrow();
    expect(await kvs.delete('a:1')).toBe(true);
  });

  it('rule → second person approves → correct → RESOLVED → re-asserted → REOPENED', async () => {
    const { court, id } = await ruled();
    expect((await court.decide(id, ANALYST, 'approve')).status).toBe('DECISION_REJECTED');
    expect((await court.decide(id, REVIEWER, 'approve')).status).toBe('OK');
    const r = await court.svc.execute(court.tenantId, REVIEWER, id);
    if (r.status !== 'OK') throw new Error(r.error);
    expect(r.certificate!.verdict).toBe('RESOLVED');
    expect(court.site.issues.get(DEMO_ISSUE)!.description).toContain(DEMO_RULE);

    expect(await demoEvents.reassert(court)).toBe(1);
    const [entry] = await court.svc.forIssue(court.tenantId, ANALYST, DEMO_ISSUE, true);
    expect(entry!.record!.history.map((c) => c.verdict)).toEqual(['RESOLVED', 'REOPENED']);
  });

  it('an edit to a cited source after approval refuses the write', async () => {
    const { court, id } = await ruled();
    await court.decide(id, REVIEWER, 'approve');
    expect(demoEvents.editDecisionPage(court)).toBe(true);
    const before = court.site.writes.length;
    const r = await court.svc.execute(court.tenantId, REVIEWER, id);
    if (r.status !== 'OK') throw new Error(r.error);
    expect(r.outcome.code).toBe('EVIDENCE_CHANGED');
    expect(court.site.writes.length).toBe(before);
  });

  it('a restricted decision page means the write is refused, not guessed', async () => {
    const { court, id } = await ruled();
    await court.decide(id, REVIEWER, 'approve');
    expect(demoEvents.restrictDecisionPage(court)).toBe(true);
    const r = await court.svc.execute(court.tenantId, REVIEWER, id);
    if (r.status !== 'OK') throw new Error(r.error);
    expect(r.outcome.state).not.toBe('EXECUTED');
    expect(demoEvents.editDecisionPage(court, 'nope')).toBe(false);
    expect(demoEvents.restrictDecisionPage(court, 'nope')).toBe(false);
  });

  it('recording a ruling alone is ORDER_PENDING; reject and unknown ids are handled', async () => {
    const { court, id } = await ruled('record_ruling');
    await court.decide(id, REVIEWER, 'approve');
    const r = await court.svc.execute(court.tenantId, REVIEWER, id);
    if (r.status !== 'OK') throw new Error(r.error);
    expect(r.certificate!.verdict).toBe('ORDER_PENDING');
    expect((await court.decide('prop_nope', REVIEWER, 'approve')).status).toBe('NOT_FOUND');
    const none = demoCourt();
    expect(await none.findings('case-none')).toEqual([]);
  });

  it('a Confluence page edit marks rulings that read the page due, and the re-hearing reopens', async () => {
    const { court, id } = await ruled();
    await court.decide(id, REVIEWER, 'approve');
    const r = await court.svc.execute(court.tenantId, REVIEWER, id);
    if (r.status !== 'OK') throw new Error(r.error);
    expect(r.certificate!.verdict).toBe('RESOLVED');

    // The decision page is rewritten and no longer states the rule.
    court.site.pages.get('7001')!.text = 'Decision record. Export controls are under discussion.';
    const ctx = { installContext: `ari:cloud:confluence::site/${court.tenantId}` };
    expect(await handleConfluenceChange({ content: { id: '7001', type: 'page' } }, ctx, court.kvs)).toEqual([
      DEMO_ISSUE,
    ]);
    const [entry] = await court.svc.forIssue(court.tenantId, ANALYST, DEMO_ISSUE, true);
    expect(entry!.record!.history.map((c) => c.verdict)).toEqual(['RESOLVED', 'REOPENED']);

    // Unrelated pages and malformed events mark nothing.
    expect(await handleConfluenceChange({ content: { id: 999 } }, ctx, court.kvs)).toEqual([]);
    expect(parseConfluenceEvent({ content: { id: 'x' } }, ctx)).toBeNull();
    expect(parseConfluenceEvent({ content: { id: 7001 } }, {})).toBeNull();
    expect(parseConfluenceEvent({ page: { id: 7001 } }, { cloudId: court.tenantId })).toEqual({
      tenantId: court.tenantId,
      pageId: '7001',
    });
  });
});
