/**
 * The but-for test: which decisions carried a verdict, found by taking them
 * away and trying the plan again. Because the engine is deterministic, this is
 * the cause itself and not a guess about it, so the tests re-run the check
 * without the named decisions and expect the verdict to change.
 */
import { describe, expect, it } from 'vitest';
import { butForTest } from '../../src/core/causation';
import { checkPlan, type PlanCheckInput } from '../../src/core/planCheck';
import type { EvidenceRecord } from '../../src/core/types';
import { decisionEvidence } from '../../src/meko/court';
import { NORTHWIND_PLANS, NORTHWIND_RECORD } from '../../benchmarks/meko-set';

const NOW = new Date('2026-10-28T00:00:00Z');
const plan = (text: string): EvidenceRecord => ({
  ...decisionEvidence({ id: 'ev_plan', text, source: 'manual' }, 't'),
  sourceObjectId: 'plan',
});
const input = (text: string, record: Array<[string, string]>): PlanCheckInput => ({
  tenantId: 't',
  plan: plan(text),
  record: record.map(([id, t]) => decisionEvidence({ id, text: t, source: 'confluence' }, 't')),
  now: NOW,
});
const without = (i: PlanCheckInput, ids: string[]) =>
  checkPlan({ ...i, record: i.record.filter((e) => !ids.includes(e.id)) }).verdict;

const OWNER: [string, string] = ['D-1', 'The ledger service is owned by @maria.'];
const PAYOUT: [string, string] = ['D-2', 'merchant payout must be additionally approved by the controller.'];
const LIMIT: [string, string] = ['D-3', 'The approval threshold for refund is $5,000.'];

describe('the but-for test', () => {
  it('names the one decision that stopped a plan, and what the verdict would have been', () => {
    const i = input('The ledger service is owned by @bob.', [OWNER, PAYOUT, LIMIT]);
    expect(checkPlan(i).verdict).toBe('STOP');
    expect(butForTest(i)).toEqual({
      verdict: 'STOP',
      set: ['D-1'],
      without: 'UNCHECKED',
      smallest: true,
      each: [{ decisionId: 'D-1', without: 'UNCHECKED' }],
    });
  });

  it('needs both decisions gone when either one alone would have stopped the plan', () => {
    const i = input(
      'The ledger service is owned by @bob. This merchant payout does not require additional approval.',
      [OWNER, PAYOUT, LIMIT],
    );
    const r = butForTest(i);
    expect(r).toMatchObject({ verdict: 'STOP', set: ['D-1', 'D-2'], smallest: true, each: [] });
    expect(without(i, ['D-1'])).toBe('STOP');
    expect(without(i, ['D-2'])).toBe('STOP');
    expect(without(i, ['D-1', 'D-2'])).toBe(r?.without);
  });

  it('finds a second decision that says the same thing, though the check only cites the first', () => {
    const i = input('The ledger service is owned by @maria.', [
      OWNER,
      ['D-9', 'The owner of ledger service is @maria.'],
    ]);
    expect(checkPlan(i).followed).toHaveLength(1);
    expect(butForTest(i)).toMatchObject({ verdict: 'CLEAR', set: ['D-1', 'D-9'], without: 'UNCHECKED' });
  });

  it('says nothing carried an UNCHECKED verdict', () => {
    expect(butForTest(input('This loyalty points migration is fine.', [OWNER]))).toBeNull();
  });

  it('holds on every Northwind plan: the set changes the verdict and nothing smaller does', () => {
    let tried = 0;
    for (const p of NORTHWIND_PLANS) {
      const i: PlanCheckInput = {
        tenantId: 't',
        plan: plan(p.text),
        record: NORTHWIND_RECORD.map((d) => decisionEvidence(d, 't')),
        now: NOW,
      };
      const r = butForTest(i);
      if (!r) {
        expect(checkPlan(i).verdict).toBe('UNCHECKED');
        continue;
      }
      tried++;
      expect(without(i, r.set), p.id).toBe(r.without);
      expect(r.without, p.id).not.toBe(r.verdict);
      if (r.smallest)
        for (const id of r.set)
          expect(
            without(
              i,
              r.set.filter((x) => x !== id),
            ),
            `${p.id} without only part of the set`,
          ).toBe(r.verdict);
    }
    expect(tried).toBeGreaterThan(10);
  });
});
