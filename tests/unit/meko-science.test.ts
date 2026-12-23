import { describe, expect, it } from 'vitest';
import { InMemoryMeko } from '../../src/meko/inMemory';
import { replayDecision, runMekoCourt } from '../../src/meko/court';
import { SCIENCE_PLANS, SCIENCE_RECORD } from '../../benchmarks/science-set';

const NOW = new Date('2026-10-28T00:00:00Z');
const VERDICT = { CONTRADICTION: 'STOP', CONSISTENT: 'CLEAR', INSUFFICIENT: 'REVIEW' } as const;

describe('the maths and physics court run', () => {
  it('rules every answer as expected, with a history whose last era is the ruling, and replays it', async () => {
    const run = await runMekoCourt({
      meko: new InMemoryMeko(),
      datapackName: 'science-test',
      decisions: SCIENCE_RECORD,
      plans: SCIENCE_PLANS,
      now: NOW,
      vocabulary: 'science',
      recallLimit: 12,
    });
    expect(run.decisions).toHaveLength(SCIENCE_PLANS.length);
    for (const d of run.decisions) {
      expect(d.verdict, d.planText).toBe(VERDICT[d.expected as keyof typeof VERDICT]);
      expect(d.history?.length, d.planText).toBeGreaterThan(0);
      expect(d.history!.at(-1)!.verdict).toBe(d.verdict);
      const r = await replayDecision(
        {
          planText: d.planText,
          author: d.author,
          receipt: d.receipt,
          decisionIds: d.retrieved.map((x) => x.decisionId),
        },
        SCIENCE_RECORD,
        NOW,
        { vocabulary: 'science' },
      );
      expect(r.matches, d.planText).toBe(true);
    }
  });

  it('rules the CODATA 2014 Planck value CLEAR in its own era and STOP once the value became exact', async () => {
    const run = await runMekoCourt({
      meko: new InMemoryMeko(),
      datapackName: 'science-test',
      decisions: SCIENCE_RECORD,
      plans: SCIENCE_PLANS.filter((p) => p.text.includes('6.626070040e-34')),
      now: NOW,
      vocabulary: 'science',
      recallLimit: 12,
    });
    const h = run.decisions[0]!.history!;
    expect(h.find((e) => e.from === '2015-06-25')?.verdict).toBe('CLEAR');
    expect(h.at(-1)).toMatchObject({ from: '2019-05-20', verdict: 'STOP' });
  });
});
