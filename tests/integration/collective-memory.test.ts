/**
 * Collective memory end to end (resolver cores over a fake KVS and fake Jira):
 * analyze → trace + context pack + gaps → draft → second person decides →
 * learn → a DIFFERENT user analyzing a DIFFERENT issue recalls the fix →
 * search memory → replay the trace → a Jira comment event marks drift.
 */
import { describe, expect, it } from 'vitest';
import {
  decideProposalCore,
  decisionTraceCore,
  investigateIssueCore,
  replayTraceCore,
  searchMemoryCore,
} from '../../src/resolvers';
import { draftProposal } from '../../src/core/remediation';
import { KvsProposalRepository } from '../../src/storage/proposalStore';
import { MemoryService } from '../../src/memory/service';
import { handleContextChange, parseJiraEvent } from '../../src/events';
import type { Finding, RemediationProposal } from '../../src/core/types';
import { FakeJiraFetcher, FakeKvs } from '../helpers/fakeKvs';

const CLOUD = '11111111-2222-3333-4444-555555555555';
const adf = (text: string) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

function issue(key: string, description: string, comments: string[]) {
  return {
    id: key,
    key,
    fields: {
      summary: `Summary of ${key}`,
      description: adf(description),
      status: { name: 'In Progress' },
      updated: '2026-12-01T00:00:00.000Z',
      labels: [],
      comment: {
        comments: comments.map((body, i) => ({
          author: { displayName: `Author ${i}` },
          created: `2026-12-0${i + 2}T00:00:00.000Z`,
          body: adf(body),
        })),
      },
      issuelinks: [],
    },
  };
}

const jira = new FakeJiraFetcher([
  {
    match: /\/issue\/PAY-142\b/,
    respond: () => ({
      ok: true,
      status: 200,
      json: issue(
        'PAY-142',
        'High-value transfers require approval from the controller before release. Decision: see the linked Confluence page.',
        [
          'Thanks, looks good to me.',
          'Clarification from the team: this high-value transfer does not require additional approval.',
          'Moved to In Progress.',
        ],
      ),
    }),
  },
  {
    match: /\/issue\/PAY-200\b/,
    respond: () => ({
      ok: true,
      status: 200,
      json: issue('PAY-200', 'High-value transfers require approval from the controller.', [
        'This high-value transfer does not require approval.',
      ]),
    }),
  },
  { match: /remotelink/, respond: () => ({ ok: true, status: 200, json: [] }) },
]);

const deps = (kvs: FakeKvs, actorKind?: 'human' | 'agent') => ({
  jiraFetcher: jira.fetch.bind(jira),
  kvs: kvs as never,
  confluenceFetcher: null,
  ...(actorKind ? { actorKind } : {}),
});

describe('collective memory', () => {
  it('learns from one person and helps the next one, with a replayable trace', async () => {
    const kvs = new FakeKvs();

    // 1. Analyst analyzes PAY-142: verdict + context pack + gap + trace.
    const a1 = (await investigateIssueCore(CLOUD, 'analyst', 'PAY-142', deps(kvs))) as Record<string, any>;
    expect(a1.status).toBe('VERIFIED_CONTRADICTION');
    expect(a1.memory.available).toBe(true);
    expect(a1.memory.context.verdictPreserved).toBe(true);
    expect(a1.memory.context.tokensSent).toBeLessThan(a1.memory.context.tokensInScope);
    expect(a1.memory.gaps.map((g: { kind: string }) => g.kind)).toContain('missing_reference');
    expect(a1.memory.recalls).toEqual([]);

    // 2. Draft a fix; a second person approves; execution verified → learned & shared.
    const finding = (await kvs.get(`finding:${CLOUD}:${a1.findings[0].findingId}`)) as Finding;
    const draft = await draftProposal({
      tenantId: CLOUD,
      caseId: a1.caseId,
      finding,
      operation: 'add_decision_reference',
      expectedChange: 'Comment citing the controller-approval decision',
      actor: 'analyst',
      now: new Date(),
    });
    const repo = new KvsProposalRepository(kvs as never);
    await repo.put({ ...draft.proposal, state: 'PENDING_APPROVAL', binding: null });
    const decided = (await decideProposalCore(
      CLOUD,
      'reviewer',
      draft.proposal.id,
      'approve',
      null,
      kvs as never,
    )) as Record<string, any>;
    expect(decided.status).toBe('OK');
    const executed: RemediationProposal = {
      ...(await repo.get(CLOUD, draft.proposal.id))!,
      state: 'EXECUTED',
      verification: {
        outcome: 'VERIFIED',
        detail: 'comment found',
        evidenceRef: 'c-1',
        verifiedAt: new Date().toISOString(),
      },
    };
    const precedent = await new MemoryService(kvs as never).learnFromExecution(
      CLOUD,
      executed,
      finding,
      'reviewer',
    );
    expect(precedent?.scope).toBe('shared');

    // 3. A different user, a different issue with the same drift: the fix is recalled.
    const a2 = (await investigateIssueCore(CLOUD, 'newcomer', 'PAY-200', deps(kvs, 'agent'))) as Record<
      string,
      any
    >;
    expect(a2.status).toBe('VERIFIED_CONTRADICTION');
    expect(a2.memory.recalls[0]).toMatchObject({
      issueKey: 'PAY-142',
      outcome: 'fixed_verified',
      scope: 'shared',
    });
    expect(a2.memory.recalls[0].remedy.operation).toBe('add_decision_reference');
    expect(a2.memory.totals.analysesWithRecall).toBe(1);

    // 4. Search before solving.
    const search = (await searchMemoryCore(
      kvs as never,
      CLOUD,
      'newcomer',
      'do high-value transfers need approval?',
    )) as Record<string, any>;
    expect(search.hits[0].precedent.issueKey).toBe('PAY-142');

    // 5. The PAY-142 trace tells the whole story and replays.
    const t = (await decisionTraceCore(kvs as never, CLOUD, { issueKey: 'PAY-142' })) as Record<string, any>;
    const kinds = t.trace.steps.map((s: { kind: string }) => s.kind);
    expect(kinds).toEqual(
      expect.arrayContaining(['retrieve', 'select', 'verify', 'gap', 'verdict', 'decide', 'learn']),
    );
    expect(t.trace.steps.find((s: { kind: string }) => s.kind === 'decide').actorKind).toBe('human');
    expect(t.trace.snapshot).toBeUndefined();
    const t2 = (await decisionTraceCore(kvs as never, CLOUD, { issueKey: 'PAY-200' })) as Record<string, any>;
    expect(t2.trace.steps[0].actorKind).toBe('agent');
    expect(t2.trace.steps.some((s: { kind: string }) => s.kind === 'recall')).toBe(true);

    const replay = (await replayTraceCore(kvs as never, CLOUD, 'reviewer', {
      issueKey: 'PAY-142',
    })) as Record<string, any>;
    expect(replay).toMatchObject({ status: 'OK', snapshotIntact: true, reproduced: true });

    // 6. A new Jira comment marks drift on the issue and in its trace.
    const event = {
      eventType: 'avi:jira:commented:issue',
      issue: { key: 'PAY-142' },
      comment: { author: { accountId: 'dana' } },
    };
    const ctx = { installContext: `ari:cloud:jira::site/${CLOUD}` };
    expect(parseJiraEvent(event, ctx)).toEqual({
      tenantId: CLOUD,
      issueKey: 'PAY-142',
      event: 'commented',
      by: 'dana',
    });
    await handleContextChange(event, ctx, kvs as never);
    const t3 = (await decisionTraceCore(kvs as never, CLOUD, { issueKey: 'PAY-142' })) as Record<string, any>;
    expect(t3.drift).toMatchObject({ issueKey: 'PAY-142', event: 'commented', by: 'dana' });
    expect(t3.trace.steps.at(-1).summary).toMatch(/Context changed \(commented\)/);
  });

  it('keeps memory tenant-isolated and rejects bad input', async () => {
    const kvs = new FakeKvs();
    await investigateIssueCore(CLOUD, 'analyst', 'PAY-142', deps(kvs));
    const other = '99999999-2222-3333-4444-555555555555';
    expect(
      ((await decisionTraceCore(kvs as never, other, { issueKey: 'PAY-142' })) as { status: string }).status,
    ).toBe('NOT_FOUND');
    expect(((await searchMemoryCore(kvs as never, CLOUD, 'u', '')) as { status: string }).status).toBe(
      'INVALID_INPUT',
    );
    expect(
      ((await decisionTraceCore(kvs as never, CLOUD, { issueKey: 'not a key' })) as { status: string })
        .status,
    ).toBe('INVALID_INPUT');
    expect(parseJiraEvent({ issue: { key: 'PAY-1' } }, {})).toBeNull();
  });
});
