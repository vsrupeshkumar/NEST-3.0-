/**
 * The retrial: when a decision changes, which past rulings no longer hold?
 * Including plans that were let through only because nothing was on record yet,
 * which no search through what a ruling read could ever find.
 */
import { describe, expect, it } from 'vitest';
import { InMemoryMeko } from '../../src/meko/inMemory';
import { runMekoCourt } from '../../src/meko/court';
import { auditDocket } from '../../src/meko/docket';
import { changeRecord } from '../../src/meko/retrial';
import { changedIds, retryCase } from '../../src/meko/retry';
import { readRecord } from '../../src/meko/clerk';
import type { Json } from '../../src/meko/client';
import type { DecisionOnRecord } from '../../src/meko/record';
import { NORTHWIND_PLANS, NORTHWIND_RECORD } from '../../benchmarks/meko-set';

const NOW = new Date('2026-10-28T00:00:00Z');
const LATER = new Date('2026-11-05T00:00:00Z');
const without = (id: string) => NORTHWIND_RECORD.filter((d) => d.id !== id);
const court = async (
  decisions: DecisionOnRecord[],
  meko = new InMemoryMeko({ extract: false }),
  now = NOW,
) => {
  const run = await runMekoCourt({ meko, datapackName: 'northwind', decisions, plans: NORTHWIND_PLANS, now });
  return { meko, run, id: run.datapackId };
};
const DEC = (id: string) => NORTHWIND_RECORD.find((d) => d.id === id)!;

describe('the retrial', () => {
  it('finds the plan that was let through before the decision existed', async () => {
    const { meko, run, id } = await court(without('DEC-101'));
    expect(run.decisions[0]!.verdict).toBe('UNCHECKED');
    const r = await changeRecord(
      meko,
      id,
      { kind: 'add', decision: DEC('DEC-101') },
      { now: LATER, record: true },
    );
    const flip = r.flips.find((f) => f.planId === 'plan_01')!;
    expect(flip).toMatchObject({ from: 'UNCHECKED', to: 'STOP', readIt: false, because: ['DEC-101'] });
    // Looking through what each ruling read finds none of them.
    expect(r.foundByLookup).toBe(0);
    expect((await readRecord(meko, id))!.number).toBe(2);
  });

  it('lifts a STOP whose decision was withdrawn, and tells the shared memory so', async () => {
    const { meko, id } = await court(NORTHWIND_RECORD);
    const r = await changeRecord(meko, id, { kind: 'withdraw', id: 'DEC-101' }, { now: LATER, record: true });
    expect(r.flips.find((f) => f.planId === 'plan_01')).toMatchObject({
      from: 'STOP',
      to: 'UNCHECKED',
      readIt: true,
    });
    const all = (await meko.call('memory_get_all', {
      conversation_id: 'c'.repeat(32),
      datapack_id: id,
      promoted: true,
      page_size: 100,
    })) as Json;
    const notices = (all.promoted_memories as Json[])
      .map((m) => String(m.data))
      .filter((t) => t.startsWith('[recall '));
    expect(notices.length).toBeGreaterThan(0);
    expect(notices.join()).toMatch(/no longer stands/);
  });

  it('previews a change without writing anything', async () => {
    const { meko, id } = await court(NORTHWIND_RECORD);
    const before = meko.snapshot();
    const r = await changeRecord(
      meko,
      id,
      { kind: 'withdraw', id: 'DEC-101' },
      { now: LATER, record: false },
    );
    expect(r.flips.length).toBeGreaterThan(0);
    expect(meko.snapshot()).toEqual(before);
  });

  it('leaves a docket that still audits, and does not report the same flip twice', async () => {
    const { meko, id } = await court(NORTHWIND_RECORD);
    const first = await changeRecord(
      meko,
      id,
      { kind: 'withdraw', id: 'DEC-101' },
      { now: LATER, record: true },
    );
    const audit = await auditDocket(meko, id);
    expect(audit.cases).toHaveLength(NORTHWIND_PLANS.length + first.flips.length);
    expect(audit.cases.filter((c) => c.outcome === 'does-not-add-up')).toEqual([]);
    expect(audit.problems).toEqual([]);
    const next = await changeRecord(
      meko,
      id,
      {
        kind: 'add',
        decision: { id: 'DEC-900', text: 'The wiki service is owned by @zed.', source: 'jira' },
      },
      { now: LATER, record: true },
    );
    expect(next.flips).toEqual([]);
  });

  it('agrees with a full re-run of the court, for every decision added, withdrawn or reversed', async () => {
    const base = await court(NORTHWIND_RECORD);
    const read = async (c: Awaited<ReturnType<typeof court>>) => {
      const { readCases } = await import('../../src/meko/retrial');
      return readCases(c.meko, c.id);
    };
    const full = await read(base);
    let flips = 0;
    for (const d of NORTHWIND_RECORD) {
      const less = without(d.id);
      const rerun = new Map((await court(less)).run.decisions.map((x) => [x.planId, x.verdict]));
      for (const { file } of full) {
        const now = await retryCase(file, changedIds(NORTHWIND_RECORD, less), less, NOW);
        expect(now.verdict, `${file.plan_id} without ${d.id}`).toBe(rerun.get(file.plan_id));
        if (now.verdict !== file.verdict) flips++;
      }
      for (const { file } of await read(await court(less))) {
        const now = await retryCase(file, changedIds(less, NORTHWIND_RECORD), NORTHWIND_RECORD, NOW);
        expect(now.verdict, `${file.plan_id} with ${d.id} added`).toBe(
          full.find((x) => x.file.plan_id === file.plan_id)!.file.verdict,
        );
      }
    }
    expect(flips).toBeGreaterThan(5);
  }, 30_000);
});
