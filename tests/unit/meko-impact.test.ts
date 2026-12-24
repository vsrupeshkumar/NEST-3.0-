/** One policy change, and the three different things it does to past rulings. */
import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { MekoClient } from '../../src/meko/client';
import { putOnRecord, readRecord } from '../../src/meko/clerk';
import { memoriesOn, openDatapack } from '../../src/meko/desk';
import { checkOnePlan } from '../../src/meko/gate';
import { supportSets } from '../../src/meko/impact';
import { InMemoryMeko } from '../../src/meko/inMemory';
import { changeRecord } from '../../src/meko/retrial';
import { retrialWords } from '../../src/meko/mcpServer';
import { standInServer, type StandInOptions } from '../../src/meko/standIn';

const NOW = new Date('2026-12-01T09:00:00Z');
const LATER = new Date('2026-12-02T09:00:00Z');
const RECORD = [
  {
    id: 'R17',
    text: 'Refunds of at least $5,000 require a second approval in production.',
    source: 'confluence' as const,
  },
  { id: 'R21', text: 'The ledger service is owned by @mei.', source: 'jira' as const },
  { id: 'R30', text: 'Refund records are kept for 7 years.', source: 'confluence' as const },
];

let server: Server | null = null;
afterEach(() => server?.close());
async function serve(o: StandInOptions = {}) {
  server = standInServer(new InMemoryMeko({ extract: true }), o);
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  return () => new MekoClient({ url, timeoutMs: 5000 });
}

describe('one change to the record', () => {
  it('changes a verdict, changes a reason, and leaves the rest alone', async () => {
    const client = await serve();
    const { id } = await openDatapack(client(), 'impact-test');
    await putOnRecord(client(), id, RECORD, NOW);
    const check = async (author: string, text: string, now: Date) =>
      checkOnePlan({ meko: client(), datapack: 'impact-test', now }, { author, text });
    const stale = await check('a1', RECORD[0]!.text, NOW);
    const owner = await check('a2', RECORD[1]!.text, NOW);
    const kept = await check('a3', RECORD[2]!.text, NOW);
    expect([stale, owner, kept].map((r) => r.verdict)).toEqual(['CLEAR', 'CLEAR', 'CLEAR']);

    const lower = { kind: 'amend' as const, id: 'R17', text: RECORD[0]!.text.replace('$5,000', '$2,500') };
    // The preview says who is affected, and writes nothing.
    const preview = await changeRecord(client(), id, lower, { record: false, now: LATER });
    expect(preview.impact.map((i) => [i.author, i.effect]).sort()).toEqual([
      ['a1', 'verdict'],
      ['a2', 'none'],
      ['a3', 'none'],
    ]);
    expect((await readRecord(client(), id))!.number).toBe(1);

    await changeRecord(client(), id, lower, { record: true, now: LATER });
    const reworded = { kind: 'amend' as const, id: 'R30', text: 'Refund records are retained for 7 years.' };
    const second = await changeRecord(client(), id, reworded, { record: true, now: LATER });
    const retention = second.impact.find((i) => i.author === 'a3')!;
    expect(retention).toMatchObject({ effect: 'reason', from: 'CLEAR', to: 'CLEAR' });
    expect(retention.before[0]!.id).toBe('R30');
    expect(retention.after[0]!.id).toBe('R30.v2');
    expect(second.impact.find((i) => i.author === 'a2')!.effect).toBe('none');
    expect(retrialWords(second)).toMatch(/1 keep their verdict but rest on something else now/);

    // A client that has never seen this record rules on what holds now.
    const again = await check('a1', RECORD[0]!.text, LATER);
    expect(again.verdict).toBe('STOP');
    expect(again.message).toContain('$2,500');
  });

  it('does not file a decision twice when Meko took it and the answer was lost', async () => {
    const client = await serve({ loseReplyTo: { tool: 'memory_add', after: 2 } });
    const { id } = await openDatapack(client(), 'impact-test');
    await expect(putOnRecord(client(), id, RECORD, NOW)).rejects.toThrow();
    await putOnRecord(client(), id, RECORD, NOW);
    const texts =
      JSON.stringify([...(await memoriesOn(client(), id, false)).texts.values()]).match(/decision R\d+/g) ??
      [];
    expect(new Set(texts).size).toBe(3);
    expect(texts).toHaveLength(3);
  });
});

describe('support sets', () => {
  const file = (plan: string) => ({
    author: 'a1',
    plan,
    as_of: NOW.toISOString(),
    vocabulary: 'team' as const,
    verdict: 'STOP' as const,
  });
  it('names the fewest decisions that carry a ruling, having tried every subset', async () => {
    const s = await supportSets(
      file('Refunds of at least $9,000 require a second approval in production.'),
      RECORD,
    );
    expect(s).toMatchObject({ verdict: 'STOP', enough: ['R17'], needed: ['R17'], proof: 'every-subset' });
  });
  it('needs both when two decisions each stop the plan', async () => {
    const twice = [
      ...RECORD,
      {
        id: 'R18',
        text: 'Refunds of at least $4,000 require a second approval in production.',
        source: 'jira' as const,
      },
    ];
    const s = await supportSets(
      file('Refunds of at least $9,000 require a second approval in production.'),
      twice,
    );
    expect(s.verdict).toBe('REVIEW');
    expect(s.enough).toEqual(['R17', 'R18']);
    expect(s.needed).toHaveLength(1);
  });
});
