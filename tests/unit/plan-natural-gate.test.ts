/** Loosely worded plans: most come back UNCHECKED, but none may be wrongly cleared or wrongly stopped. */
import { expect, it } from 'vitest';
import { scoreNatural } from '../../benchmarks/plan-natural-bench';

it('never clears a natural conflict, and never stops a plan that conflicts with nothing', async () => {
  const rows = await scoreNatural();
  for (const r of rows) {
    expect(r.conflicts.CLEAR, r.name).toBe(0);
    expect(r.others.STOP, r.name).toBe(0);
  }
  // The weak spot the README admits to. If this improves, say so there too.
  expect(rows[0]!.conflicts).toEqual({ STOP: 5, REVIEW: 0, CLEAR: 0, UNCHECKED: 35 });
});
