/**
 * Collective memory, context packs, gaps and decision traces (core).
 *
 * Invariants:
 *  1. The context pack keeps the verdict: the engine on the pack alone
 *     reaches the same status and findings as on the full context.
 *  2. Memory annotates, never decides: recall does not modify findings and a
 *     verdict is identical with or without precedents.
 *  3. Governance: a precedent is shared only when a second person decided it
 *     and, for fixes, the read-back verified it. Private ones stay private.
 *  4. Gaps name what is missing instead of guessing.
 *  5. A trace replays to the same verdict; a tampered snapshot is detected.
 */
import { analyze } from '../../src/core/contradiction';
import { buildContextPack, estimateTokens } from '../../src/core/contextPack';
import { detectGaps } from '../../src/core/gaps';
import {
  learnPrecedent,
  outcomeFromVerification,
  recallPrecedents,
  searchMemory,
  suggestedRemedy,
  visibleTo,
} from '../../src/core/memory';
import { normalizeAll, resetPropositionIds } from '../../src/core/normalizer';
import { appendTraceStep, buildAnalysisTrace, explainTrace, replayTrace } from '../../src/core/trace';
import type { EvidenceRecord, Finding, RemediationProposal } from '../../src/core/types';

function ev(id: string, text: string, extra: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    id,
    tenantId: 't1',
    sourceSystem: 'jira',
    sourceObjectId: id,
    canonicalUrl: null,
    extractedText: text,
    sourceVersion: 'v1',
    observedAt: '2026-12-01T00:00:00Z',
    sourceUpdatedAt: '2026-12-01T00:00:00Z',
    contentDigest: `d-${id}`,
    accessContext: { userId: 'u1', retrievedVia: 'jira' },
    extractionMethod: 'api_field',
    verification: 'unverified',
    staleness: 'current',
    ...extra,
  };
}

const NOW = new Date('2026-12-03T10:00:00Z');

/** PAY-142 with realistic Jira chatter around the two claims. */
function noisyIssue(): EvidenceRecord[] {
  return [
    ev('desc', 'High-value transfers require approval from the controller before release.'),
    ev('c0', 'Thanks, looks good to me.'),
    ev(
      'c1',
      'Deploy log: build 4102 passed, health check 200 OK on all 12 nodes after the rollout window.'.repeat(
        6,
      ),
    ),
    ev('c2', 'Clarification from the team: this high-value transfer does not require additional approval.'),
    ev('c3', 'Moved to In Progress.'),
  ];
}

function run(evidence: EvidenceRecord[]) {
  resetPropositionIds();
  const propositions = normalizeAll(evidence);
  const result = analyze({ tenantId: 't1', evidence, propositions, affectedWork: [], now: NOW });
  return { propositions, result };
}

describe('context pack', () => {
  it('sends the claims, rejects the chatter, and keeps the verdict', () => {
    const evidence = noisyIssue();
    const { propositions, result } = run(evidence);
    expect(result.status).toBe('VERIFIED_CONTRADICTION');
    const pack = buildContextPack({
      evidence,
      propositions,
      findings: result.findings,
      fullStatus: result.status,
    });

    const sent = pack.items.filter((i) => i.decision === 'sent').map((i) => i.evidenceId);
    expect(sent.sort()).toEqual(['c2', 'desc']);
    expect(pack.items.find((i) => i.evidenceId === 'c1')!.decision).toBe('rejected');
    expect(pack.tokensInScope).toBe(evidence.reduce((n, e) => n + estimateTokens(e.extractedText), 0));
    expect(pack.tokensSent).toBeLessThan(pack.tokensInScope);
    expect(pack.reduction).toBeGreaterThan(0.5);
    expect(pack.verdictPreserved).toBe(true);
  });

  it('keeps the verdict when only one record states a claim', () => {
    const evidence = [ev('desc', 'The onboarding guide is ready for release.'), ev('c0', 'Thanks!')];
    const { propositions, result } = run(evidence);
    const pack = buildContextPack({
      evidence,
      propositions,
      findings: result.findings,
      fullStatus: result.status,
    });
    expect(pack.sentCount).toBe(2);
    expect(pack.verdictPreserved).toBe(true);
  });

  it('reports honestly when a tight budget would change the verdict', () => {
    const evidence = [
      ev('desc', 'High-value transfers require approval from the controller before release.'),
      ev('c0', 'Notes: ' + 'the vendor onboarding call covered invoices and schedules. '.repeat(30)),
      ev('c1', 'This high-value transfer does not require additional approval.'),
    ];
    const { propositions, result } = run(evidence);
    // Budget below the two cited records: they are pinned, so the verdict holds.
    const pack = buildContextPack({
      evidence,
      propositions,
      findings: result.findings,
      fullStatus: result.status,
      budgetTokens: 5,
    });
    expect(pack.verdictPreserved).toBe(true);
    expect(pack.items.find((i) => i.evidenceId === 'c0')!.decision).toBe('rejected');
  });
});

describe('gaps', () => {
  it('reports a referenced page that is not linked, and stays quiet when it is', () => {
    const evidence = [
      ev('desc', 'Implement the vendor refund flow. Decision: see the linked Confluence page.'),
    ];
    expect(detectGaps({ evidence, findings: [] }).map((g) => g.kind)).toEqual(['missing_reference']);
    const withPage = [
      ...evidence,
      ev('p1', 'Refunds over $500 require finance approval.', { sourceSystem: 'confluence' }),
    ];
    expect(detectGaps({ evidence: withPage, findings: [] })).toEqual([]);
  });

  it('reports a named decision no source states, not one another source states', () => {
    const lonely = [
      ev('c0', 'Refunds follow the 2024 refund policy and do not require additional approval.'),
    ];
    const gaps = detectGaps({ evidence: lonely, findings: [] });
    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.detail).toContain('2024 refund policy');
    const covered = [...lonely, ev('desc', 'This policy supersedes the 2024 refund policy.')];
    expect(detectGaps({ evidence: covered, findings: [] })).toEqual([]);
  });

  it('reports unreadable, stale and unavailable sources', () => {
    const kinds = detectGaps({
      evidence: [ev('old', 'Owner is @alice.', { staleness: 'stale' })],
      findings: [],
      skipped: [{ source: 'confluence', id: '98765', reason: 'not permitted' }],
      confluence: 'not-installed',
    }).map((g) => g.kind);
    expect(kinds.sort()).toEqual(['source_unavailable', 'stale_evidence', 'unreadable_source']);
  });
});

function proposalFor(finding: Finding, overrides: Partial<RemediationProposal> = {}): RemediationProposal {
  return {
    id: 'prop_abc',
    tenantId: 't1',
    caseId: 'case-pay-142',
    targetSystem: 'jira',
    target: 'PAY-142',
    operation: 'add_decision_reference',
    expectedChange: 'Comment citing the controller-approval decision',
    payload: {},
    payloadDigest: 'd',
    supportingFindingIds: [finding.findingId],
    risk: 'low',
    state: 'EXECUTED',
    actor: 'analyst',
    createdAt: NOW.toISOString(),
    binding: null,
    verificationRequirements: [],
    ...overrides,
  };
}

describe('precedent memory', () => {
  const evidence = noisyIssue();
  const { result } = run(evidence);
  const finding = result.findings[0]!;

  it('shares a verified fix decided by a second person; keeps an unverified one private', () => {
    const shared = learnPrecedent({
      proposal: proposalFor(finding),
      finding,
      outcome: 'fixed_verified',
      decidedBy: 'reviewer',
      now: NOW,
    });
    expect(shared.scope).toBe('shared');
    expect(shared.remedy?.operation).toBe('add_decision_reference');
    const priv = learnPrecedent({
      proposal: proposalFor(finding),
      finding,
      outcome: 'fixed_unverified',
      decidedBy: 'reviewer',
      now: NOW,
    });
    expect(priv.scope).toBe('private');
    expect(visibleTo(priv, 'someone-else')).toBe(false);
    expect(visibleTo(priv, 'reviewer')).toBe(true);
    expect(
      outcomeFromVerification({ outcome: 'VERIFIED', detail: '', evidenceRef: null, verifiedAt: '' }),
    ).toBe('fixed_verified');
    expect(outcomeFromVerification(null)).toBe('fixed_unverified');
  });

  it('recalls a fix on a different issue with the same drift, without touching the verdict', () => {
    const precedent = learnPrecedent({
      proposal: proposalFor(finding),
      finding,
      outcome: 'fixed_verified',
      decidedBy: 'reviewer',
      now: NOW,
    });
    const other = [
      ev('desc2', 'High-value transfers require approval from the controller.'),
      ev('c9', 'This high-value transfer does not require approval.'),
    ];
    const { result: r2 } = run(other);
    const before = JSON.stringify(r2);
    const recalls = recallPrecedents(r2.findings, [precedent], 'new-user');
    expect(JSON.stringify(r2)).toBe(before);
    expect(recalls).toHaveLength(1);
    expect(recalls[0]!.issueKey).toBe('PAY-142');
    expect(recalls[0]!.similarity).toBeGreaterThanOrEqual(0.45);
    expect(suggestedRemedy(recalls, r2.findings[0]!.findingId)?.remedy?.operation).toBe(
      'add_decision_reference',
    );
    // The issue a precedent was learned on does not "recall" itself.
    expect(recallPrecedents(r2.findings, [precedent], 'new-user', 3, precedent.issueKey)).toEqual([]);
  });

  it('does not recall an unrelated precedent', () => {
    const precedent = learnPrecedent({
      proposal: proposalFor(finding),
      finding,
      outcome: 'fixed_verified',
      decidedBy: 'reviewer',
      now: NOW,
    });
    const unrelated = [
      ev('a', 'The payments service is owned by @alice.'),
      ev('b', 'Owner of the payments service is @bob.'),
    ];
    const { result: r3 } = run(unrelated);
    expect(recallPrecedents(r3.findings, [precedent], 'u')).toEqual([]);
  });

  it('searches memory by meaning words and reports a gap when nothing is known', () => {
    const precedent = learnPrecedent({
      proposal: proposalFor(finding),
      finding,
      outcome: 'fixed_verified',
      decidedBy: 'reviewer',
      now: NOW,
    });
    const hit = searchMemory('does a high-value transfer need approval?', [precedent], 'u');
    expect(hit.hits[0]!.precedent.issueKey).toBe('PAY-142');
    expect(hit.hits[0]!.relevance).toBeGreaterThan(0.5);
    const miss = searchMemory('klarna fallback', [precedent], 'u');
    expect(miss.hits).toEqual([]);
    expect(miss.gap).toMatch(/Nothing remembered/);
  });
});

describe('decision trace', () => {
  it('records every gate, replays to the same verdict, and detects tampering', async () => {
    const evidence = noisyIssue();
    const { propositions, result } = run(evidence);
    const pack = buildContextPack({
      evidence,
      propositions,
      findings: result.findings,
      fullStatus: result.status,
    });
    const trace = await buildAnalysisTrace({
      traceId: 'tr_1',
      tenantId: 't1',
      issueKey: 'PAY-142',
      actor: 'u1',
      now: NOW,
      evidence,
      propositions,
      verdict: result.status,
      findings: result.findings,
      pack,
      recalls: [],
      gaps: [],
    });
    expect(trace.steps.map((s) => s.kind)).toEqual(['retrieve', 'select', 'detect', 'verify', 'verdict']);
    expect(trace.steps.find((s) => s.kind === 'verify')!.passed).toBe(true);

    const replay = await replayTrace(trace);
    expect(replay).toMatchObject({
      snapshotIntact: true,
      reproduced: true,
      status: 'VERIFIED_CONTRADICTION',
    });

    const tampered = {
      ...trace,
      snapshot: trace.snapshot.map((e) => (e.id === 'c2' ? { ...e, extractedText: 'All good.' } : e)),
    };
    const r2 = await replayTrace(tampered);
    expect(r2.snapshotIntact).toBe(false);
    expect(r2.reproduced).toBe(false);

    const later = appendTraceStep(trace, {
      at: NOW.toISOString(),
      actor: 'reviewer',
      actorKind: 'human',
      kind: 'decide',
      summary: 'Approved prop_abc',
      refs: ['prop_abc'],
    });
    expect(later.steps.at(-1)!.seq).toBe(trace.steps.length + 1);
    expect(explainTrace(later)).toMatch(
      /PAY-142: verified contradiction\. 1 pair\(s\) passed every gate\..*Decided by reviewer\./,
    );
  });
});

describe('finding ids (regression: collided across issues after a counter reset)', () => {
  it('differ across issues and repeat for the same pair', () => {
    const pair = (k: string) => [
      ev(`${k}-d`, 'High-value transfers require approval from the controller.'),
      ev(`${k}-c`, 'This high-value transfer does not require approval.'),
    ];
    const a = run(pair('PAY-142')).result.findings[0]!.findingId;
    const b = run(pair('PAY-143')).result.findings[0]!.findingId;
    const again = run(pair('PAY-142')).result.findings[0]!.findingId;
    expect(a).not.toBe(b);
    expect(again).toBe(a);
    expect(a).toMatch(/^finding_[0-9a-z]{14}$/);
  });
});
