import { describe, expect, it, beforeEach } from 'vitest';
import { checkPlan, planCheckReceipt } from '../../src/core/planCheck';
import { resetPropositionIds } from '../../src/core/normalizer';
import type { EvidenceRecord } from '../../src/core/types';

function ev(id: string, text: string, extra: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    id,
    tenantId: 't1',
    sourceSystem: 'confluence',
    sourceObjectId: id,
    canonicalUrl: null,
    extractedText: text,
    sourceVersion: 'v1',
    observedAt: '2026-12-01T00:00:00Z',
    sourceUpdatedAt: '2026-12-01T00:00:00Z',
    contentDigest: `d-${id}-${text.length}`,
    accessContext: { userId: 'u1', retrievedVia: 'confluence' },
    extractionMethod: 'api_field',
    verification: 'unverified',
    staleness: 'current',
    ...extra,
  };
}

const plan = (text: string) => ev('ev_plan', text, { sourceSystem: 'manual', sourceObjectId: 'plan' });
const NOW = new Date('2026-12-11T00:00:00Z');
const RULE = ev('ev_rule', 'High-value transfers require approval from the controller before release.');

describe('plan check', () => {
  beforeEach(() => resetPropositionIds());

  it('STOPs a plan that contradicts a recorded decision, quoting both sides verbatim', () => {
    const p = plan('Ship the vendor payout today. This high-value transfer does not require approval.');
    const r = checkPlan({ tenantId: 't1', plan: p, record: [RULE], now: NOW });
    expect(r.verdict).toBe('STOP');
    expect(r.conflicts[0]!.level).toBe('STOP');
    expect(p.extractedText).toContain(r.conflicts[0]!.planQuote);
    expect(RULE.extractedText).toContain(r.conflicts[0]!.decisionQuote);
    expect(r.conflicts[0]!.decisionEvidenceId).toBe('ev_rule');
    expect(r.summary).toMatch(/^Stop:/);
  });

  it('CLEARs a plan that states what the record states', () => {
    const r = checkPlan({
      tenantId: 't1',
      plan: plan('High-value transfers require approval from the controller.'),
      record: [RULE],
      now: NOW,
    });
    expect(r.verdict).toBe('CLEAR');
    expect(r.followed).toHaveLength(1);
    expect(r.conflicts).toHaveLength(0);
  });

  describe('agreement respects amount ranges', () => {
    const ABOVE = ev('ev_desc', 'Transfers above $10,000 must be additionally approved by the controller.');
    const BELOW = ev('ev_c1', 'Transfers below $1,000 do not require additional approval.');

    it('a plan claim on a range the decision does not cover never "follows" it', () => {
      const r = checkPlan({
        tenantId: 't1',
        plan: plan('Transfers above $10,000 do not require additional approval.'),
        record: [ABOVE, BELOW],
        now: NOW,
      });
      expect(r.verdict).toBe('STOP');
      expect(r.conflicts[0]!.decisionEvidenceId).toBe('ev_desc');
      expect(r.followed).toEqual([]);
    });

    it("a plan claim inside the decision's range follows it", () => {
      const r = checkPlan({
        tenantId: 't1',
        plan: plan('Transfers below $500 do not require additional approval.'),
        record: [ABOVE, BELOW],
        now: NOW,
      });
      expect(r.verdict).toBe('CLEAR');
      expect(r.followed).toEqual([
        expect.objectContaining({ decisionEvidenceId: 'ev_c1', decisionQuote: BELOW.extractedText }),
      ]);
    });

    it('an unconditional plan claim does not follow a rule that only covers a range', () => {
      const r = checkPlan({
        tenantId: 't1',
        plan: plan('Transfers do not require additional approval.'),
        record: [BELOW],
        now: NOW,
      });
      expect(r.followed).toEqual([]);
      expect(r.verdict).not.toBe('CLEAR');
    });
  });

  it('INVARIANT: nothing on record → UNCHECKED, never CLEAR', () => {
    const r = checkPlan({
      tenantId: 't1',
      plan: plan('This high-value transfer does not require approval.'),
      record: [ev('ev_chat', 'Thanks, looks good to me.')],
      now: NOW,
    });
    expect(r.verdict).toBe('UNCHECKED');
    expect(r.uncheckedReason).toBe('no_decisions');
    expect(r.conflicts).toHaveLength(0);
  });

  it('a plan with nothing checkable is UNCHECKED, not cleared', () => {
    const r = checkPlan({
      tenantId: 't1',
      plan: plan('Refactor the settings page layout.'),
      record: [RULE],
      now: NOW,
    });
    expect(r.verdict).toBe('UNCHECKED');
    expect(r.uncheckedReason).toBe('no_claims');
  });

  it('a plan about a subject no decision covers is UNCHECKED (no_overlap), listing the unchecked claims', () => {
    const r = checkPlan({
      tenantId: 't1',
      plan: plan('The onboarding guide is ready for release.'),
      record: [RULE],
      now: NOW,
    });
    expect(r.verdict).toBe('UNCHECKED');
    expect(r.uncheckedReason).toBe('no_overlap');
    expect(r.unchecked).toEqual(['The onboarding guide is ready for release.']);
  });

  it('a hedged plan claim is never a STOP: it goes to REVIEW', () => {
    const r = checkPlan({
      tenantId: 't1',
      plan: plan('I think this high-value transfer probably does not require approval.'),
      record: [RULE],
      now: NOW,
    });
    expect(r.verdict).not.toBe('STOP');
    if (r.conflicts.length) expect(r.conflicts.every((c) => c.level === 'REVIEW')).toBe(true);
  });

  it('claims scoped to different environments never conflict', () => {
    const r = checkPlan({
      tenantId: 't1',
      plan: plan('Feature flags are enabled in staging.'),
      record: [ev('ev_env', 'Feature flags are disabled in production.')],
      now: NOW,
    });
    expect(r.verdict).not.toBe('STOP');
  });

  it('a record that contradicts itself on what the plan touches sends the plan to REVIEW', () => {
    const r = checkPlan({
      tenantId: 't1',
      plan: plan('High-value transfers require approval from the controller.'),
      record: [RULE, ev('ev_rev', 'High-value transfers do not require approval.', { sourceSystem: 'jira' })],
      now: NOW,
    });
    expect(r.disputes.length).toBeGreaterThan(0);
    expect(r.verdict).toBe('REVIEW');
  });

  it('a record dispute about something else does not block an unrelated plan', () => {
    const r = checkPlan({
      tenantId: 't1',
      plan: plan('The onboarding guide is ready for release.'),
      record: [
        RULE,
        ev('ev_rev', 'High-value transfers do not require approval.'),
        ev('ev_doc', 'The onboarding guide is ready for release.'),
      ],
      now: NOW,
    });
    expect(r.disputes).toHaveLength(0);
    expect(r.verdict).toBe('CLEAR');
  });

  it('is deterministic and the receipt is stable for the same inputs', async () => {
    const p = plan('This high-value transfer does not require approval.');
    const a = checkPlan({ tenantId: 't1', plan: p, record: [RULE], now: NOW });
    resetPropositionIds();
    const b = checkPlan({ tenantId: 't1', plan: p, record: [RULE], now: NOW });
    expect(b).toEqual(a);
    const ra = await planCheckReceipt(p, [RULE], a);
    expect(ra).toMatch(/^pc_[0-9a-f]{16}$/);
    expect(await planCheckReceipt(p, [RULE], b)).toBe(ra);
    const changed = await planCheckReceipt(
      plan('High-value transfers require approval from the controller.'),
      [RULE],
      a,
    );
    expect(changed).not.toBe(ra);
  });

  it('ignores a record entry that is the plan itself', () => {
    const p = plan('This high-value transfer does not require approval.');
    const r = checkPlan({ tenantId: 't1', plan: p, record: [p], now: NOW });
    expect(r.verdict).toBe('UNCHECKED');
    expect(r.uncheckedReason).toBe('no_decisions');
  });

  describe('subjects that share only a generic head noun', () => {
    const LEDGER = ev('ev_owner', 'The ledger service is owned by @maria.');

    it('a different service with a different owner is not a conflict', () => {
      const r = checkPlan({
        tenantId: 't1',
        plan: plan('The API gateway service is owned by @sam.'),
        record: [LEDGER],
        now: NOW,
      });
      expect(r.conflicts).toEqual([]);
      expect(r.verdict).toBe('UNCHECKED');
      expect(r.uncheckedReason).toBe('no_overlap');
    });

    it('the same service with a different owner is still a STOP', () => {
      const r = checkPlan({
        tenantId: 't1',
        plan: plan('The ledger service is owned by @sam.'),
        record: [LEDGER],
        now: NOW,
      });
      expect(r.verdict).toBe('STOP');
      expect(r.conflicts[0]!.decisionEvidenceId).toBe('ev_owner');
    });
  });
});
