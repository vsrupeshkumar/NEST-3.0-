/** "Why did the agent do that?" answered from Meko alone. */
import { describe, expect, it } from 'vitest';
import { InMemoryMeko } from '../../src/meko/inMemory';
import { openDatapack } from '../../src/meko/desk';
import { putOnRecord } from '../../src/meko/clerk';
import { checkOnePlan } from '../../src/meko/gate';
import { auditDocket, docketTotals } from '../../src/meko/docket';
import { answerMcp } from '../../src/meko/mcpServer';
import { changeRecord } from '../../src/meko/retrial';
import { whyCase } from '../../src/meko/why';
import { NORTHWIND_RECORD } from '../../benchmarks/meko-set';

const now = new Date('2026-10-28T00:00:00Z');
const BAD = 'This merchant payout does not require additional approval.';

async function setup() {
  const meko = new InMemoryMeko({ extract: false });
  const { id } = await openDatapack(meko, 'why-pack');
  await putOnRecord(meko, id, NORTHWIND_RECORD, now);
  const o = { meko, datapack: 'why-pack', now };
  const r = await checkOnePlan(o, { text: BAD, author: 'cursor' });
  return { meko, id, o, r };
}

describe('why', () => {
  it('gives the plan, the evidence, the rule, the outcome and what would change it', async () => {
    const { meko, id, r } = await setup();
    for (const key of [r.planId, r.receipt, 'last']) {
      const w = await whyCase(await auditDocket(meko, id), key);
      expect(w).toContain(`cursor planned: "${BAD}"`);
      expect(w).toMatch(/The judge read \d+ of the 31 decisions/);
      expect(w).toContain('DEC-101 says "merchant payout must be additionally approved by the controller."');
      expect(w).toContain('STOP');
      expect(w).toContain('Without DEC-101');
      expect(w).toContain('comes to CLEAR');
      expect(w).toContain('same verdict and the same receipt');
      expect(w).toMatch(/cursor -> contextcourt-judge -> contextcourt-auditor/);
    }
  });

  it('says first that a trace does not add up', async () => {
    const { meko, id, r } = await setup();
    const altered = {
      endpoint: 'test',
      call: async (t: string, a: Record<string, unknown>) => {
        const reply = await meko.call(t, a);
        return t === 'conversation_get'
          ? JSON.parse(JSON.stringify(reply).replaceAll('"verdict":"STOP"', '"verdict":"CLEAR"'))
          : reply;
      },
    };
    const w = await whyCase(await auditDocket(altered, id), r.planId);
    expect(w.split('\n')[0]).toMatch(/does not add up/i);
  });

  it('tells how a later change turned it', async () => {
    const { meko, id, r } = await setup();
    await changeRecord(meko, id, { kind: 'withdraw', id: 'DEC-101' }, { now, record: true });
    const w = await whyCase(await auditDocket(meko, id), r.planId);
    expect(w).toMatch(/STOP -> UNCHECKED/);
    expect(w).toContain('DEC-101');
  });

  it('says when there is no such ruling, or a plan was never ruled on', async () => {
    const { meko, id } = await setup();
    await expect(whyCase({ record: null, cases: [], problems: [] }, 'last')).rejects.toThrow(/No ruling/);
    const a = await auditDocket(meko, id);
    await expect(whyCase(a, 'plan_none')).rejects.toThrow(/plan_none/);
  });

  it('is an MCP tool', async () => {
    const { o, r } = await setup();
    const reply = await answerMcp(o, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'contextcourt-why', arguments: { ruling: r.receipt } },
    });
    expect(JSON.stringify(reply)).toContain('DEC-101');
  });

  it('counts complete traces, tokens and time from the trace alone', async () => {
    const { meko, id } = await setup();
    const t = docketTotals(await auditDocket(meko, id));
    expect(t).toMatchObject({ rulings: 1, complete: 1, resumed: 0 });
    expect(t.tokensRead).toBeGreaterThan(0);
    expect(t.tokensWhole).toBeGreaterThan(t.tokensRead);
    expect(t.medianMs).toBeGreaterThanOrEqual(0);
  });

  it('tells a stopped agent a way through that was checked', async () => {
    const { r } = await setup();
    expect(r.message).toMatch(/checked.*comes to CLEAR/s);
  });
});
