/**
 * Loosely worded plans: none may be wrongly cleared or wrongly stopped, and
 * nothing the original engine stopped may be lost.
 *
 * This used to pin the exact counts of 0.17 (5 of 40 conflicts stopped). Those
 * rulings are kept, case by case, in benchmarks/contextcon/baseline.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { naturalCases, ruleNatural, scoreNatural } from '../../benchmarks/plan-natural-bench';

it('never clears a natural conflict, and never stops a plan that conflicts with nothing', async () => {
  const rows = await scoreNatural();
  for (const r of rows) {
    expect(r.conflicts.CLEAR, r.name).toBe(0);
    expect(r.others.STOP, r.name).toBe(0);
  }
  // Set before the clause reader was tuned any further: at least 10 of 40, up from 5.
  expect(rows[0]!.conflicts.STOP).toBeGreaterThanOrEqual(10);
});

it('still stops every conflict the original engine stopped', async () => {
  const before = readFileSync(
    resolve(import.meta.dirname, '../../benchmarks/contextcon/baseline/original.jsonl'),
    'utf8',
  )
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as { id: string; dataset: string; verdict: string });
  const stopped = new Set(
    before
      .filter((r) => ['natural', 'targeted', 'holdout'].includes(r.dataset) && r.verdict === 'STOP')
      .map((r) => r.id),
  );
  expect(stopped.size).toBe(16);
  for (const c of naturalCases().filter((x) => stopped.has(x.id)))
    expect(await ruleNatural(c), c.id).toBe('STOP');
});
