/**
 * The clerk keeps the record in Meko: every decision as a memory other agents
 * can find, and a manifest that says, word for word, what the record is. A new
 * process must be able to read the record back from Meko alone, and a change to
 * it must leave the version before it in place.
 */
import { describe, expect, it } from 'vitest';
import { InMemoryMeko } from '../../src/meko/inMemory';
import { putOnRecord, readRecord, recordVersions } from '../../src/meko/clerk';
import { AGENTS, openDatapack } from '../../src/meko/desk';
import { MekoError, type Json, type MekoTools } from '../../src/meko/client';
import { amendRecord, decisionMemoryText, type DecisionOnRecord } from '../../src/meko/record';
import { NORTHWIND_RECORD } from '../../benchmarks/meko-set';

const T1 = new Date('2026-10-28T00:00:00Z');
const T2 = new Date('2026-11-02T09:30:00Z');
const D = (id: string, text: string, extra: Partial<DecisionOnRecord> = {}): DecisionOnRecord => ({
  id,
  text,
  source: 'confluence',
  ...extra,
});
const OWNER = D('DEC-1', 'The ledger service is owned by @maria.');
const LIMIT = D('DEC-2', 'The approval threshold for refund is $5,000.', { source: 'jira' });
const NEW = D('DEC-3', 'merchant payout must be additionally approved by the controller.');

const setup = async () => {
  const meko = new InMemoryMeko({ extract: false });
  const { id } = await openDatapack(meko, 'northwind');
  return { meko, id };
};
const memory = async (meko: MekoTools, datapackId: string, id: string) =>
  (await meko.call('memory_get_by_id', {
    memory_id: id,
    datapack_id: datapackId,
    conversation_id: 'c'.repeat(32),
  })) as Json;

describe('the record in Meko', () => {
  it('is read back word for word by a process that only knows the datapack', async () => {
    const { meko, id } = await setup();
    expect(await readRecord(meko, id)).toBeNull();
    const put = await putOnRecord(meko, id, NORTHWIND_RECORD, T1);
    expect(put).toMatchObject({ number: 1, previous: null, alreadyOnFile: false });
    expect(put.added).toHaveLength(NORTHWIND_RECORD.length);
    const read = (await readRecord(meko, id))!;
    expect(read.hash).toBe(put.hash);
    expect(read.number).toBe(1);
    expect(read.filedAt).toBe(T1.toISOString());
    expect(read.decisions).toEqual(
      [...NORTHWIND_RECORD].sort((a, b) => (a.id < b.id ? -1 : 1)).map((d) => JSON.parse(JSON.stringify(d))),
    );
    for (const d of read.decisions) {
      const m = await memory(meko, id, read.memoryIds.get(d.id)!);
      expect(m.memory).toBe(decisionMemoryText(d));
      expect(m.agent_id).toBe(AGENTS.clerk);
    }
  });

  it('adds nothing when the same record is put on file again, in any order', async () => {
    const { meko, id } = await setup();
    const first = await putOnRecord(meko, id, NORTHWIND_RECORD, T1);
    const before = meko.snapshot();
    const again = await putOnRecord(meko, id, [...NORTHWIND_RECORD].reverse(), T2);
    expect(again).toMatchObject({
      hash: first.hash,
      alreadyOnFile: true,
      added: [],
      changed: [],
      removed: [],
    });
    expect(meko.snapshot()).toEqual(before);
  });

  it('files a change as a new version that names the one before it, and touches only what changed', async () => {
    const { meko, id } = await setup();
    const v1 = await putOnRecord(meko, id, [OWNER, LIMIT], T1);
    const memories = meko.snapshot().memories;
    const v2 = await putOnRecord(
      meko,
      id,
      amendRecord([OWNER, LIMIT], { kind: 'add', decision: NEW }, T2),
      T2,
    );
    expect(v2).toMatchObject({ number: 2, previous: v1.hash, added: ['DEC-3'], changed: [], removed: [] });
    // The two decisions that did not change are not stored a second time.
    expect(meko.snapshot().memories).toBe(memories + 1);

    // Withdrawing a decision ends it on a day. Its words stay on record, and its memory now says so.
    const after = amendRecord((await readRecord(meko, id))!.decisions, { kind: 'withdraw', id: 'DEC-1' }, T2);
    const v3 = await putOnRecord(meko, id, after, T2);
    expect(v3).toMatchObject({ number: 3, previous: v2.hash, added: [], changed: ['DEC-1'], removed: [] });
    const now = (await readRecord(meko, id))!;
    expect(now.decisions.find((d) => d.id === 'DEC-1')).toEqual({ ...OWNER, until: '2026-11-02' });
    expect((await memory(meko, id, now.memoryIds.get('DEC-1')!)).memory).toBe(
      '[decision DEC-1] The ledger service is owned by @maria. (in force until 2026-11-02)',
    );

    // Every version is still there, newest first, each named by the one after it.
    const versions = await recordVersions(meko, id);
    expect(versions.problems).toEqual([]);
    expect(versions.versions.map((v) => [v.number, v.hash, v.previous])).toEqual([
      [3, v3.hash, v2.hash],
      [2, v2.hash, v1.hash],
      [1, v1.hash, null],
    ]);
    expect((await readRecord(meko, id, v1.hash))!.decisions).toEqual([OWNER, LIMIT]);
  });

  it('marks a decision that has left the record, so an agent reading the memory is not misled', async () => {
    const { meko, id } = await setup();
    await putOnRecord(meko, id, [OWNER, LIMIT], T1);
    const mem = (await readRecord(meko, id))!.memoryIds.get('DEC-1')!;
    const v2 = await putOnRecord(meko, id, [LIMIT], T2);
    expect(v2.removed).toEqual(['DEC-1']);
    expect((await memory(meko, id, mem)).memory).toMatch(
      /^\[off the record since 2026-11-02: decision DEC-1\]/,
    );
  });

  it('can go back to an earlier record without the history folding onto itself', async () => {
    const { meko, id } = await setup();
    const v1 = await putOnRecord(meko, id, [OWNER], T1);
    await putOnRecord(meko, id, [{ ...OWNER, text: 'The ledger service is owned by @bob.' }], T2);
    const v3 = await putOnRecord(meko, id, [OWNER], T2);
    expect(v3.hash).not.toBe(v1.hash);
    expect(v3.number).toBe(3);
    expect((await readRecord(meko, id))!.decisions).toEqual([OWNER]);
    expect((await recordVersions(meko, id)).versions).toHaveLength(3);
  });

  it('says so when a manifest is missing, was changed, or two versions follow the same one', async () => {
    const { meko, id } = await setup();
    const v1 = await putOnRecord(meko, id, [OWNER], T1);
    const v2 = await putOnRecord(meko, id, [OWNER, LIMIT], T2);
    const tamper = (change: (args: Json, reply: Json) => Json): MekoTools => ({
      endpoint: meko.endpoint,
      call: async (tool, args) => {
        const reply = (await meko.call(tool, args)) as Json;
        return tool === 'artifact_get' ? change(args, reply) : reply;
      },
    });
    const gone = tamper((args, reply) => {
      if (args.content_hash === v1.hash)
        throw new MekoError('artifact_get: ARTIFACT_EXPIRED', 'ARTIFACT_EXPIRED');
      return reply;
    });
    expect((await recordVersions(gone, id)).problems.join()).toMatch(
      /version 1.*(gone|not in the datapack)/i,
    );
    const changed = tamper((args, reply) =>
      args.content_hash === v2.hash
        ? { ...reply, content_base64: Buffer.from('{"kind":"contextcourt-record"}').toString('base64') }
        : reply,
    );
    expect((await recordVersions(changed, id)).problems.join()).toMatch(/does not match its hash/);
    await expect(readRecord(changed, id)).rejects.toThrow(/does not match its hash/);
  });

  it('refuses an amendment that makes no sense', () => {
    expect(() => amendRecord([OWNER], { kind: 'withdraw', id: 'DEC-9' }, T2)).toThrow(
      /DEC-9 is not on record/,
    );
    expect(() => amendRecord([OWNER], { kind: 'add', decision: OWNER }, T2)).toThrow(/already on record/);
    expect(() => amendRecord([OWNER], { kind: 'add', decision: D('bad id', 'x') }, T2)).toThrow(/id/);
    expect(() => amendRecord([OWNER], { kind: 'add', decision: D('DEC-5', '  ') }, T2)).toThrow(/text/);
    const gone = amendRecord([OWNER], { kind: 'withdraw', id: 'DEC-1' }, T2);
    expect(() => amendRecord(gone, { kind: 'withdraw', id: 'DEC-1' }, T2)).toThrow(/no longer in force/);
  });

  it('replaces a decision by ending the old one and starting a new one, never by editing it', () => {
    const next = amendRecord(
      [OWNER, LIMIT],
      { kind: 'amend', id: 'DEC-1', text: 'The ledger service is owned by @bob.' },
      T2,
    );
    expect(next).toEqual([
      { ...OWNER, until: '2026-11-02' },
      LIMIT,
      {
        id: 'DEC-1.v2',
        text: 'The ledger service is owned by @bob.',
        source: 'confluence',
        from: '2026-11-02',
      },
    ]);
    const third = amendRecord(
      next,
      { kind: 'amend', id: 'DEC-1.v2', text: 'The ledger service is owned by @ana.' },
      T2,
    );
    expect(third.at(-1)!.id).toBe('DEC-1.v3');
  });
});
