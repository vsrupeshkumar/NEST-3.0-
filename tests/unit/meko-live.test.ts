/** What the Meko Court page does in the browser, on the runs recorded in docs/contextcon. */
import { describe, expect, it } from 'vitest';
import { RUNS } from '../../src/frontend/meko/runs';
import { flipsFor, replayNow, ruleOn } from '../../src/frontend/meko/live';

const team = RUNS.find((r) => r.id === 'team')!.data;

describe('the recorded runs, live in the browser', () => {
  it('replays every recorded ruling of both runs to its own receipt', async () => {
    for (const { data } of RUNS)
      for (const d of data.run.decisions)
        expect(await replayNow(data, d), d.planId).toEqual({ matches: true, receipt: d.receipt });
  });

  it('does not reproduce a ruling whose words were changed', async () => {
    const d = team.run.decisions[0]!;
    expect((await replayNow(team, { ...d, planText: `${d.planText} Today.` })).matches).toBe(false);
  });

  it("rules on a visitor's own plan and quotes both sides", async () => {
    const r = await ruleOn(team, 'Merchant payout does not require additional approval.');
    expect(r.verdict).toBe('STOP');
    expect(r.conflicts[0]!.decisionEvidenceId).toBe('DEC-101');
  });

  it('shows the decisions that share its words when it cannot check a plan', async () => {
    const r = await ruleOn(team, 'Rework the merchant payout flow to skip the controller.');
    expect(r.verdict).toBe('UNCHECKED');
    expect(r.near[0]!.id).toBe('DEC-101');
    expect((await ruleOn(team, 'Paint the office blue.')).near).toEqual([]);
  });

  it('shows which rulings flip when a decision goes, and when one arrives', async () => {
    const gone = await flipsFor(team, { kind: 'withdraw', id: 'DEC-101' });
    expect(gone.map((f) => f.planId)).toContain('plan_01');
    expect(gone[0]).toMatchObject({ from: 'STOP', readIt: true });
    const target = team.run.decisions.find((d) => d.verdict === 'UNCHECKED')!;
    const came = await flipsFor(team, {
      kind: 'add',
      decision: { id: 'DEC-900', text: target.planText.replace(/\bis\b/, 'is not'), source: 'manual' },
    });
    for (const f of came) expect(f.readIt).toBe(false);
  });

  it('says when each run was made and as of which day it ruled', () => {
    for (const { data } of RUNS) {
      expect(data.madeAt).toMatch(/^\d{4}-\d\d-\d\dT/);
      expect(data.run.ranAt.slice(0, 10)).toBe('2026-10-28');
    }
  });
});
