/** A way through a STOP is only offered after the engine has checked it. */
import { describe, expect, it } from 'vitest';
import { checkPlan } from '../../src/core/planCheck';
import { planEvidenceFrom } from '../../src/core/planCheck';
import { wayThrough } from '../../src/core/wayThrough';
import { TENANT, evidenceOf, type DecisionOnRecord } from '../../src/meko/record';
import { NORTHWIND_PLANS, NORTHWIND_RECORD } from '../../benchmarks/meko-set';

const now = new Date('2026-10-28T00:00:00Z');
const input = async (plan: string, record: DecisionOnRecord[]) => ({
  tenantId: TENANT,
  plan: await planEvidenceFrom(TENANT, 'cursor', plan, now.toISOString()),
  record: await Promise.all(record.map(evidenceOf)),
  now,
});

describe('wayThrough', () => {
  it('puts the decision in place of the sentence it stops, and leaves the rest', async () => {
    const plan = 'The ledger service is owned by @maria. The approval threshold for refund is $25,000.';
    const w = wayThrough(await input(plan, NORTHWIND_RECORD));
    expect(w).toEqual({
      swaps: [
        {
          planQuote: 'The approval threshold for refund is $25,000.',
          decisions: [{ id: 'DEC-102', quote: 'The approval threshold for refund is $5,000.' }],
        },
      ],
      plan: 'The ledger service is owned by @maria. The approval threshold for refund is $5,000.',
      verdict: 'CLEAR',
    });
  });

  it('is checked: what it offers never comes to STOP', async () => {
    let stops = 0;
    for (const p of NORTHWIND_PLANS) {
      const i = await input(p.text, NORTHWIND_RECORD);
      if (checkPlan(i).verdict !== 'STOP') continue;
      stops++;
      const w = wayThrough(i);
      expect(w).not.toBeNull();
      const again = checkPlan(await input(w!.plan, NORTHWIND_RECORD));
      expect(again.verdict).toBe(w!.verdict);
      expect(again.verdict).not.toBe('STOP');
    }
    expect(stops).toBe(9);
  });

  it('offers nothing when the record itself disagrees, or the plan was not stopped', async () => {
    const twice: DecisionOnRecord[] = [
      { id: 'X', text: 'The approval threshold for refund is $5,000.', source: 'manual' },
      { id: 'Y', text: 'The approval threshold for refund is $9,000.', source: 'jira' },
    ];
    expect(wayThrough(await input('The approval threshold for refund is $25,000.', twice))).toBeNull();
    expect(
      wayThrough(await input('The approval threshold for refund is $5,000.', NORTHWIND_RECORD)),
    ).toBeNull();
  });
});
