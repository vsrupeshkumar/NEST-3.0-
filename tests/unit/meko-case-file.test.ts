/**
 * The case file: what the auditor files for every ruling. It must hold all a
 * stranger needs to try the case again (the plan as ruled on, every decision
 * the judge read word for word, the as-of time and the vocabulary), it must
 * notice when any of it was changed, and no personal data from a plan may
 * reach Meko on the way.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { InMemoryMeko } from '../../src/meko/inMemory';
import { runMekoCourt, type CourtRun } from '../../src/meko/court';
import { parseCaseFile, tryAgain, type CaseFile } from '../../src/meko/caseFile';
import type { Json } from '../../src/meko/client';
import { NORTHWIND_PLANS, NORTHWIND_RECORD } from '../../benchmarks/meko-set';

const NOW = new Date('2026-10-28T00:00:00Z');
const CONV = 'c'.repeat(32);

async function bytesOf(meko: InMemoryMeko, run: CourtRun, hash: string): Promise<string> {
  const a = (await meko.call('artifact_get', {
    content_hash: hash,
    datapack_id: run.datapackId,
    conversation_id: CONV,
  })) as Json;
  return Buffer.from(String(a.content_base64), 'base64').toString('utf8');
}

describe('the case file', () => {
  const meko = new InMemoryMeko();
  let run: CourtRun;
  const files: CaseFile[] = [];
  beforeAll(async () => {
    run = await runMekoCourt({
      meko,
      datapackName: 'northwind',
      decisions: NORTHWIND_RECORD,
      plans: NORTHWIND_PLANS,
      now: NOW,
    });
    for (const d of run.decisions) {
      const parsed = parseCaseFile(await bytesOf(meko, run, d.artifactHash!));
      expect(parsed.problem).toBeNull();
      files.push(parsed.file!);
    }
  });
  const file = (planId: string): CaseFile => structuredClone(files.find((f) => f.plan_id === planId)!);

  it('is enough, on its own, to reach the same verdict and receipt', async () => {
    expect(files).toHaveLength(NORTHWIND_PLANS.length);
    for (const [i, f] of files.entries()) {
      const again = await tryAgain(f);
      expect(again, f.plan_id).toMatchObject({ ok: true, problems: [] });
      expect(again.receipt).toBe(run.decisions[i]!.receipt);
      expect(again.verdict).toBe(run.decisions[i]!.verdict);
    }
  });

  it('holds the plan, every decision the judge read word for word, and which of them carried the verdict', () => {
    const f = file('plan_01');
    expect(f).toMatchObject({
      kind: 'contextcourt-case',
      version: 2,
      author: 'claude-code',
      plan: 'This merchant payout does not require additional approval.',
      as_of: NOW.toISOString(),
      vocabulary: 'team',
      but_for: { set: ['DEC-101'], without: 'UNCHECKED', smallest: true },
    });
    const read = run.decisions[0]!.retrieved.map((r) => r.decisionId).sort();
    expect(f.record.map((d) => d.id)).toEqual(read);
    for (const d of f.record) expect(NORTHWIND_RECORD.find((x) => x.id === d.id)!.text).toBe(d.text);
  });

  it.each<[string, (f: CaseFile) => void, RegExp]>([
    ['a decision was reworded', (f) => (f.record[0]!.text = 'Anything goes.'), /digest/],
    [
      'the plan was reworded',
      (f) => (f.plan = 'This merchant payout requires additional approval.'),
      /verdict|receipt/,
    ],
    ['the verdict was changed', (f) => (f.verdict = 'CLEAR'), /verdict/],
    ['the receipt was changed', (f) => (f.receipt = 'pc_0000000000000000'), /receipt/],
    ['a decision was dropped', (f) => void f.record.splice(0, 1), /receipt/],
    ['a quote was invented', (f) => (f.conflicts[0]!.decisionQuote = 'Payouts are free.'), /quote/],
  ])('does not add up when %s', async (_name, change, why) => {
    const f = file('plan_01');
    change(f);
    const again = await tryAgain(f);
    expect(again.ok).toBe(false);
    expect(again.problems.join('\n')).toMatch(why);
  });

  it('is refused, with the reason, when it is not a case file at all', () => {
    expect(parseCaseFile('not json').problem).toMatch(/not JSON/);
    expect(parseCaseFile('{"kind":"something-else"}').problem).toMatch(/not a ContextCourt case file/);
    // Receipts filed before version 2 hold no plan text, so they cannot be tried again alone.
    const old = JSON.stringify({ receipt: 'pc_a4130e70b93600ab', plan_id: 'p', verdict: 'CLEAR' });
    expect(parseCaseFile(old).problem).toMatch(/before case files held the plan/);
    expect(parseCaseFile(JSON.stringify({ ...file('plan_01'), record: 'none' })).problem).toMatch(/record/);
  });
});

describe('personal data in a plan', () => {
  it('is pseudonymized before anything reaches Meko', async () => {
    const meko = new InMemoryMeko();
    const run = await runMekoCourt({
      meko,
      datapackName: 'northwind',
      decisions: NORTHWIND_RECORD,
      plans: [
        {
          id: 'plan_pii',
          author: 'claude-code',
          text: 'The ledger service is owned by bob.stone@example.com.',
        },
      ],
      now: NOW,
    });
    expect(run.decisions[0]!.verdict).toBe('STOP');
    const sent = JSON.stringify(
      meko.calls.map((c) =>
        c.tool === 'artifact_put'
          ? Buffer.from(String(c.args.content_base64), 'base64').toString('utf8')
          : c.args,
      ),
    );
    expect(sent).not.toContain('bob.stone');
    expect(sent).toMatch(/\[email:[0-9a-f]{6}\]/);
    expect(JSON.stringify(run)).not.toContain('bob.stone');
    // What was filed is what was ruled on, so it tries again to the same receipt.
    const f = parseCaseFile(await bytesOf(meko, run, run.decisions[0]!.artifactHash!)).file!;
    expect((await tryAgain(f)).ok).toBe(true);
  });
});
