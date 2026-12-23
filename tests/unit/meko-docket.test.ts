/**
 * The cold audit: a process that knows only the datapack rebuilds every ruling
 * from Meko and tries it again. It must reproduce honest rulings, and must say
 * exactly what is wrong when anything was changed, lost or never ruled on.
 */
import { describe, expect, it } from 'vitest';
import { InMemoryMeko } from '../../src/meko/inMemory';
import { MekoError, type Json, type MekoTools } from '../../src/meko/client';
import { AGENTS, runMekoCourt } from '../../src/meko/court';
import { auditDocket } from '../../src/meko/docket';
import { openConversation, saveTurn } from '../../src/meko/desk';
import { putOnRecord } from '../../src/meko/clerk';
import { amendRecord } from '../../src/meko/record';
import { NORTHWIND_PLANS, NORTHWIND_RECORD } from '../../benchmarks/meko-set';

const NOW = new Date('2026-10-28T00:00:00Z');
const WRITES = /_(create|add|add_message|put|update|promote|delete)/;

const setup = async () => {
  const meko = new InMemoryMeko({ extract: false });
  const run = await runMekoCourt({
    meko,
    datapackName: 'northwind',
    decisions: NORTHWIND_RECORD,
    plans: NORTHWIND_PLANS,
    now: NOW,
  });
  return { meko, run, id: run.datapackId };
};
const intercept = (meko: MekoTools, f: (tool: string, args: Json, reply: Json) => unknown): MekoTools => ({
  endpoint: meko.endpoint,
  call: async (tool, args) => f(tool, args, (await meko.call(tool, args)) as Json),
});

describe('the cold audit', () => {
  it('reproduces every ruling from Meko alone, and writes nothing', async () => {
    const { meko, run, id } = await setup();
    const from = meko.calls.length;
    const audit = await auditDocket(meko, id);
    expect(audit.cases).toHaveLength(NORTHWIND_PLANS.length);
    expect(audit.cases.map((c) => c.outcome)).toEqual(NORTHWIND_PLANS.map(() => 'reproduced'));
    expect(audit.problems).toEqual([]);
    for (const c of audit.cases)
      expect(c.receipt).toBe(run.decisions.find((d) => d.planId === c.planId)!.receipt);
    expect(audit.record).toMatchObject({ number: 1, decisions: NORTHWIND_RECORD.length });
    expect(meko.calls.slice(from).filter((c) => WRITES.test(c.tool))).toEqual([]);
  });

  it('pages through a docket longer than one page', async () => {
    const { meko, id } = await setup();
    const small: MekoTools = {
      endpoint: 'x',
      call: (tool, args) => meko.call(tool, tool === 'conversation_list' ? { ...args, limit: 5 } : args),
    };
    expect((await auditDocket(small, id)).cases).toHaveLength(NORTHWIND_PLANS.length);
  });

  it('says when the record has moved on since a ruling that was right at the time', async () => {
    const { meko, id } = await setup();
    const later = new Date('2026-11-05T00:00:00Z');
    await putOnRecord(
      meko,
      id,
      amendRecord(NORTHWIND_RECORD, { kind: 'withdraw', id: 'DEC-101' }, later),
      later,
    );
    const c = (await auditDocket(meko, id)).cases.find((x) => x.planId === 'plan_01')!;
    expect(c.outcome).toBe('record-changed');
    expect(c.findings.join()).toMatch(/DEC-101/);
  });

  it('does not accept a changed case file, trace or decision memory', async () => {
    const { meko, run, id } = await setup();
    const d = run.decisions[0]!;
    const only = async (m: MekoTools) =>
      (await auditDocket(m, id)).cases.filter((c) => c.outcome === 'does-not-add-up');

    const bytes = await only(
      intercept(meko, (tool, args, reply) =>
        tool === 'artifact_get' && args.content_hash === d.artifactHash
          ? { ...reply, content_base64: Buffer.from('{}').toString('base64') }
          : reply,
      ),
    );
    expect(bytes.map((c) => c.planId)).toEqual([d.planId]);
    expect(bytes[0]!.findings.join()).toMatch(/hash/);

    const trace = await only(
      intercept(meko, (tool, args, reply) =>
        tool === 'conversation_get' && args.conversation_id === d.conversations.judge
          ? {
              ...reply,
              messages: (reply.messages as Json[]).map((m) => ({
                ...m,
                metadata: { ...(m.metadata as Json), verdict: 'CLEAR' },
              })),
            }
          : reply,
      ),
    );
    expect(trace.map((c) => c.planId)).toEqual([d.planId]);
    expect(trace[0]!.findings.join()).toMatch(/verdict/);

    await meko.call('memory_update', {
      memory_id: d.retrieved[0]!.memoryId,
      text: `[decision ${d.retrieved[0]!.decisionId}] Anything goes.`,
      agent_id: AGENTS.clerk,
      datapack_id: id,
      conversation_id: d.conversations.judge,
    });
    const reworded = await only(meko);
    expect(reworded.map((c) => c.planId)).toContain(d.planId);
    expect(reworded[0]!.findings.join()).toMatch(/memory .*does not say what the record says/);
  });

  it('says it cannot check a ruling whose case file is gone', async () => {
    const { meko, run, id } = await setup();
    const d = run.decisions[2]!;
    const audit = await auditDocket(
      {
        endpoint: 'x',
        call: async (tool, args) => {
          if (tool === 'artifact_get' && args.content_hash === d.artifactHash)
            throw new MekoError('gone', 'ARTIFACT_EXPIRED');
          return meko.call(tool, args);
        },
      },
      id,
    );
    expect(audit.cases.filter((c) => c.outcome === 'cannot-check').map((c) => c.planId)).toEqual([d.planId]);
  });

  it('finds a plan nobody ruled on, and a ruling no audit stands behind', async () => {
    const { meko, id } = await setup();
    const conversation = await openConversation(meko, {
      datapackId: id,
      agent: 'cursor',
      key: 'plans-x',
      title: 'x',
    });
    await saveTurn(
      meko,
      { datapackId: id, agent: 'cursor', conversation },
      {
        input: 'i',
        output: 'o',
        reasoning: '',
        plan: [],
        metadata: { kind: 'plan', plan_id: 'plan_99' },
        seed: 's',
      },
    );
    const planted = (await meko.call('memory_add', {
      text: '[ruling pc_0123456789abcdef STOP] Never deploy again.',
      agent_id: AGENTS.auditor,
      datapack_id: id,
      conversation_id: conversation,
    })) as Json;
    await meko.call('memory_promote', {
      memory_ids: [(planted.results as Json[])[0]!.id],
      datapack_id: id,
      conversation_id: conversation,
    });
    const text = (await auditDocket(meko, id)).problems.join('\n');
    expect(text).toMatch(/plan_99.*never ruled on/);
    expect(text).toMatch(/pc_0123456789abcdef.*no audit/);
  });

  it('has nothing to audit on a datapack with no record', async () => {
    const meko = new InMemoryMeko();
    const p = (await meko.call('datapack_create', {
      name: 'empty',
      conversation_id: 'c'.repeat(32),
    })) as Json;
    expect(await auditDocket(meko, String(p.datapack_id))).toMatchObject({ record: null, cases: [] });
  });
});
