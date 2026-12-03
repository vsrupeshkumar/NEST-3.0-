/**
 * Normalizer language coverage — regression tests for real-world phrasings.
 *
 * Several of these were polarity INVERSIONS before the fix: "doesn't require
 * additional approval" and "do not require additional approval" were read as
 * REQUIRES approval, which could fabricate a verified contradiction between
 * two sources that actually agree.
 */
import { normalizeEvidence, normalizeValue, resetPropositionIds } from '../../src/core/normalizer';
import type { EvidenceRecord } from '../../src/core/types';

function ev(text: string): EvidenceRecord {
  return {
    id: 'e1',
    tenantId: 't',
    sourceSystem: 'jira',
    sourceObjectId: 'PAY-1',
    canonicalUrl: null,
    extractedText: text,
    sourceVersion: 'v1',
    observedAt: '2026-10-01T00:00:00Z',
    sourceUpdatedAt: '2026-10-01T00:00:00Z',
    contentDigest: 'd',
    accessContext: { userId: 'u', retrievedVia: 'jira' },
    extractionMethod: 'text_pattern',
    verification: 'unverified',
    staleness: 'current',
  };
}

const one = (text: string) => {
  const props = normalizeEvidence(ev(text));
  expect(props).toHaveLength(1);
  const p = props[0]!;
  return { subject: p.subject, predicate: p.predicate, object: p.object, condition: p.condition };
};

describe('normalizer: negation polarity (inversion regressions)', () => {
  beforeEach(() => resetPropositionIds());

  it.each([
    ["This transfer doesn't require additional approval.", 'transfer'],
    ['This transfer doesn’t require additional approval.', 'transfer'], // curly apostrophe
    ['Transfers do not require additional approval.', 'transfers'],
    ["Refunds don't need approval.", 'refunds'],
    ['The refund never requires additional approval.', 'refund'],
    ['Refunds no longer require approval.', 'refunds'],
    ['Small refunds are exempt from approval.', 'small refunds'],
  ])('%s → requiresAdditionalApproval=false', (text, subject) => {
    expect(one(text)).toMatchObject({ predicate: 'requiresAdditionalApproval', object: 'false', subject });
  });

  it.each([
    ['The change has not been approved.', 'false'],
    ["The change hasn't been approved yet.", 'false'],
    ['The change was never approved.', 'false'],
    ['The change was approved by the CAB.', 'true'],
  ])('%s → approved=%s', (text, object) => {
    expect(one(text)).toMatchObject({ predicate: 'approved', object, subject: 'change' });
  });

  it('reads "never allowed" as a prohibition', () => {
    expect(one('Deploys are never allowed on Fridays.')).toMatchObject({
      predicate: 'forbidden',
      object: 'true',
    });
  });

  it('skips questions — a question is not a claim', () => {
    expect(normalizeEvidence(ev('Does this refund require additional approval?'))).toHaveLength(0);
  });

  it('skips sentence-level negation rather than guess its polarity', () => {
    expect(normalizeEvidence(ev('It is not true that refunds are approved.'))).toHaveLength(0);
  });
});

describe('normalizer: subjects', () => {
  beforeEach(() => resetPropositionIds());

  it('takes the noun phrase of the clause, not trailing auxiliaries', () => {
    expect(one('Payments service is owned by @alice.').subject).toBe('payments service');
  });

  it('cuts at clause boundaries such as a colon', () => {
    expect(
      one('Clarification from the team: this high-value transfer does not require additional approval.')
        .subject,
    ).toBe('high-value transfer');
  });

  it('uses the leading noun phrase for coordinated verb phrases', () => {
    expect(
      one('The production release follows the 2024 policy and does not require additional approval.').subject,
    ).toBe('production release');
  });

  it('marks claims with no stated subject explicitly', () => {
    expect(one('No additional approval required.').subject).toBe('unspecified-subject');
  });

  it('never lets "release" inside a subject be mistaken for the operator', () => {
    expect(one('The production release is ready for release.')).toMatchObject({
      subject: 'production release',
      predicate: 'releaseReady',
      object: 'true',
    });
  });
});

describe('normalizer: numeric conditions', () => {
  beforeEach(() => resetPropositionIds());

  it.each([
    ['Transfers above $10,000 require approval from the controller.', 'amount > 10000'],
    ['Transfers over 10k require approval from the controller.', 'amount > 10000'],
    ['Transfers below $1,000 do not require additional approval.', 'amount < 1000'],
    ['Transfers of at least $5,000 require approval from finance.', 'amount >= 5000'],
    ['This transfer of $20,000 does not require additional approval.', 'amount = 20000'],
  ])('%s → %s', (text, condition) => {
    const p = one(text);
    expect(p.condition).toBe(condition);
    expect(p.subject).toMatch(/^transfers?$/);
  });

  it('never reads a bare count as a monetary amount', () => {
    expect(one('Changes for 3 teams require approval from the CAB.').condition).toBeNull();
  });
});

describe('normalizer: owners and attribute values', () => {
  beforeEach(() => resetPropositionIds());

  it.each([
    ['The payments service is owned by @alice.', 'alice'],
    ['The payments service owner: @Bob.', 'bob'],
    ['Owner of the payments service is @carol.', 'carol'],
    // Regression: the article was captured as the owner, so every
    // "owned by the X team" looked identical and real conflicts were hidden.
    ['The payments service is owned by the Core team.', 'core team'],
  ])('%s → owner %s', (text, owner) => {
    expect(one(text)).toMatchObject({ subject: 'payments service', predicate: 'owner', object: owner });
  });

  it('extracts single-valued attributes with canonical values', () => {
    expect(one('The approval threshold for refunds is $10k.')).toMatchObject({
      subject: 'refunds',
      predicate: 'value:approval-threshold',
      object: '10000',
      condition: null,
    });
    expect(one('The retention period for audit logs is 2 weeks.')).toMatchObject({
      predicate: 'value:retention-period',
      object: '14 days',
    });
  });

  it('canonicalizes equivalent values', () => {
    expect(normalizeValue('$10,000')).toBe(normalizeValue('$10k'));
    expect(normalizeValue('14 days')).toBe(normalizeValue('2 weeks'));
    expect(normalizeValue('@Alice')).toBe('alice');
  });
});

describe('approval phrasing: approver roles and sign-off synonyms', () => {
  const props = (text: string) =>
    normalizeEvidence(ev(text)).filter((p) => p.predicate === 'requiresAdditionalApproval');

  it.each([
    ['Refunds over $500 require finance approval.', 'true'],
    ['Refunds over $500 require approval.', 'true'],
    ['This change needs legal sign-off.', 'true'],
    ['Vendor payments require a controller sign off.', 'true'],
    ['Refunds over $500 do not require finance approval.', 'false'],
    ["This change doesn't need legal sign-off.", 'false'],
    ['Small refunds no longer require manager approval.', 'false'],
  ])('%s → requiresAdditionalApproval = %s', (text, polarity) => {
    const found = props(text);
    expect(found).toHaveLength(1);
    expect(found[0]!.object).toBe(polarity);
  });

  it.each([
    'The approval rate for refunds improved last quarter.',
    'Read the approval process document before starting.',
    'Does this refund require finance approval?',
    'Requires careful review of the vendor list.',
  ])('does not invent an approval rule: %s', (text) => {
    expect(props(text)).toEqual([]);
  });
});
