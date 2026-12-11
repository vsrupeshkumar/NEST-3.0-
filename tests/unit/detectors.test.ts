/**
 * Detection types beyond direct contradiction — each one was declared in the
 * domain model but never produced before. Every test also checks the safety
 * side: what must NOT be reported as verified.
 */
import { analyze, resetFindingIds, supersessionInfo } from '../../src/core/contradiction';
import { conditionCovers, conditionsOverlap } from '../../src/core/conditions';
import { normalizeAll, resetPropositionIds } from '../../src/core/normalizer';
import type { EvidenceRecord } from '../../src/core/types';

function ev(
  id: string,
  text: string,
  sourceSystem: EvidenceRecord['sourceSystem'] = 'confluence',
): EvidenceRecord {
  return {
    id,
    tenantId: 't',
    sourceSystem,
    sourceObjectId: id,
    canonicalUrl: null,
    extractedText: text,
    sourceVersion: 'v1',
    observedAt: '2026-10-01T00:00:00Z',
    sourceUpdatedAt: '2026-10-01T00:00:00Z',
    contentDigest: `d-${id}`,
    accessContext: { userId: 'u', retrievedVia: sourceSystem },
    extractionMethod: 'text_pattern',
    verification: 'unverified',
    staleness: 'current',
  };
}

function run(a: string, b: string) {
  resetPropositionIds();
  resetFindingIds();
  const evidence = [ev('e1', a), ev('e2', b, 'jira')];
  return analyze({
    tenantId: 't',
    evidence,
    propositions: normalizeAll(evidence),
    affectedWork: [],
    now: new Date('2026-10-02T00:00:00Z'),
  });
}

describe('condition-aware contradictions', () => {
  it('disjoint ranges are NOT a contradiction', () => {
    const r = run(
      'Transfers above $10,000 must be additionally approved by the controller.',
      'Transfers below $1,000 do not require additional approval.',
    );
    expect(r.status).toBe('CONSISTENT');
    expect(r.findings).toHaveLength(0);
  });

  it('overlapping ranges with opposite polarity ARE a contradiction', () => {
    const r = run(
      'Transfers above $10,000 must be additionally approved by the controller.',
      'This transfer of $20,000 does not require additional approval.',
    );
    expect(r.status).toBe('VERIFIED_CONTRADICTION');
    expect(r.findings[0]!.explanation).toContain('conditions overlap');
  });

  it('touching open bounds do not overlap; closed ones do', () => {
    expect(conditionsOverlap('amount > 100', 'amount < 100')).toBe(false);
    expect(conditionsOverlap('amount >= 100', 'amount <= 100')).toBe(true);
    expect(conditionsOverlap('amount > 100', 'amount = 100')).toBe(false);
    expect(conditionsOverlap(null, 'amount < 5')).toBe(true);
    expect(conditionsOverlap('weird', 'amount < 5')).toBe('unknown');
  });

  it('conditionCovers: the outer range must contain every amount of the inner one', () => {
    expect(conditionCovers('amount < 1000', 'amount < 500')).toBe(true);
    expect(conditionCovers('amount > 10000', 'amount = 20000')).toBe(true);
    expect(conditionCovers('amount >= 100', 'amount > 100')).toBe(true);
    expect(conditionCovers('amount > 100', 'amount >= 100')).toBe(false);
    expect(conditionCovers('amount < 1000', 'amount > 10000')).toBe(false);
    expect(conditionCovers('amount < 1000', 'amount < 5000')).toBe(false);
    expect(conditionCovers(null, 'amount < 5')).toBe(true);
    expect(conditionCovers('amount < 5', null)).toBe(false);
    expect(conditionCovers('amount ~ 5', 'amount < 5')).toBe(false);
  });

  it('two agreeing negations in different surface forms stay CONSISTENT', () => {
    // Before the normalizer fix this was a fabricated VERIFIED contradiction.
    const r = run(
      "The refund doesn't require additional approval.",
      'This refund does not require additional approval.',
    );
    expect(r.status).toBe('CONSISTENT');
  });
});

describe('ownership_inconsistency', () => {
  it('two different named owners for one subject', () => {
    const r = run('The payments service is owned by @alice.', 'The payments service owner: @bob.');
    expect(r.status).toBe('VERIFIED_CONTRADICTION');
    expect(r.findings[0]!.type).toBe('ownership_inconsistency');
    expect(r.findings[0]!.explanation).toContain('alice vs bob');
  });

  it('the same owner in different casing is consistent', () => {
    expect(
      run('The payments service is owned by @alice.', 'The payments service is owned by @Alice.').status,
    ).toBe('CONSISTENT');
  });
});

describe('incompatible_requirements', () => {
  it('one threshold stated with two values', () => {
    const r = run(
      'The approval threshold for refunds is $10,000.',
      'The approval threshold for refunds is $25,000.',
    );
    expect(r.status).toBe('VERIFIED_CONTRADICTION');
    expect(r.findings[0]!.type).toBe('incompatible_requirements');
    expect(r.findings[0]!.explanation).toContain('approval threshold');
  });

  it('the same value in different notation is consistent', () => {
    expect(
      run('The approval threshold for refunds is $10,000.', 'The approval threshold for refunds is $10k.')
        .status,
    ).toBe('CONSISTENT');
  });

  it('different attributes never conflict', () => {
    expect(
      run('The approval threshold for refunds is $10,000.', 'The spending limit for refunds is $25,000.')
        .status,
    ).toBe('CONSISTENT');
  });
});

describe('release_readiness_discrepancy', () => {
  it('declared release-ready while a blocker is recorded', () => {
    const r = run(
      'The mobile app is ready for release.',
      'An open critical defect blocks the release of the mobile app.',
    );
    expect(r.status).toBe('VERIFIED_CONTRADICTION');
    expect(r.findings[0]!.type).toBe('release_readiness_discrepancy');
  });
});

describe('decision_supersession_conflict (directional supersession)', () => {
  it('work that relies on a decision the other source supersedes is a verified conflict', () => {
    const r = run(
      'Refunds must be additionally approved by finance. This policy supersedes the 2024 refund policy.',
      'Refunds follow the 2024 refund policy and do not require additional approval.',
    );
    expect(r.status).toBe('VERIFIED_CONTRADICTION');
    expect(r.findings[0]!.type).toBe('decision_supersession_conflict');
    expect(r.findings[0]!.explanation).toContain('2024 refund policy');
  });

  it('a record that is itself superseded can never verify', () => {
    const r = run(
      'Refunds must be additionally approved by finance. This rule was superseded by the 2026 policy.',
      'Refunds do not require additional approval.',
    );
    expect(r.status).toBe('POTENTIAL_CONTRADICTION');
    expect(r.findings.every((f) => f.status !== 'VERIFIED_CONTRADICTION')).toBe(true);
  });

  it('a superseding record whose old decision is not referenced verifies normally', () => {
    const r = run(
      'Refunds must be additionally approved by finance. This policy supersedes the 2024 refund policy.',
      'Refunds do not require additional approval.',
    );
    expect(r.status).toBe('VERIFIED_CONTRADICTION');
    expect(r.findings[0]!.type).toBe('direct_semantic_contradiction');
  });

  it('reads supersession direction conservatively', () => {
    expect(supersessionInfo('This policy supersedes the 2024 policy.')).toEqual({
      supersedes: ['2024 policy'],
      selfSuperseded: false,
      ambiguous: false,
    });
    expect(supersessionInfo('This rule was superseded by DEC-12.').selfSuperseded).toBe(true);
    expect(supersessionInfo('Superseded by DEC-12.').selfSuperseded).toBe(true);
    expect(supersessionInfo('The 2024 policy was superseded by this policy.').supersedes).toEqual([
      '2024 policy',
    ]);
    // Direction unknown → ambiguous → the engine will not verify.
    expect(supersessionInfo('The 2024 policy was superseded by DEC-9.').ambiguous).toBe(true);
    expect(supersessionInfo('Pending supersession review.').ambiguous).toBe(true);
  });
});
