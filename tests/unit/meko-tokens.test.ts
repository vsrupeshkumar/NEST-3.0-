/**
 * The Meko token benchmark (benchmarks/meko-tokens.ts) on a small grid: it runs,
 * it is deterministic, the judge reads fewer tokens than the whole record, and
 * at each record's default recallLimit every verdict agrees with the
 * whole-record baseline and no labelled contradiction is missed.
 */
import { describe, expect, it } from 'vitest';
import {
  RECORDS,
  failures,
  renderMekoTokenReport,
  runMekoTokenBench,
  syntheticDecisions,
} from '../../benchmarks/meko-tokens';
import { terms } from '../../src/meko/inMemory';
import { NORTHWIND_PLANS } from '../../benchmarks/meko-set';

describe('the Meko token benchmark', () => {
  it('generates the same unrelated synthetic record for the same seed', () => {
    const a = syntheticDecisions(50, 7);
    expect(a).toEqual(syntheticDecisions(50, 7));
    expect(a).not.toEqual(syntheticDecisions(50, 8));
    expect(new Set(a.map((d) => d.id)).size).toBe(50);
    // No synthetic subject shares a word with a plan beyond the shared sentence forms (amounts aside).
    const planWords = new Set(NORTHWIND_PLANS.flatMap((p) => terms(p.text)));
    const template = new Set(
      'approval threshold service owned approved additionally prohibited without signed exception change cab ready release'.split(
        ' ',
      ),
    );
    for (const d of a)
      for (const w of terms(d.text))
        if (!template.has(w) && !/^\d+$/.test(w)) expect(planWords.has(w), `${d.id}: ${w}`).toBe(false);
  });

  it('runs on a small grid: 100% agreement and no missed contradictions at the default recallLimit', async () => {
    const result = await runMekoTokenBench({ recallLimits: [8, 12], extras: [0, 50], runs: 2 });
    const all = [...result.base, ...result.scale];
    expect(result.base).toHaveLength(4);
    expect(result.scale).toHaveLength(4);
    for (const r of all) {
      expect(r.deterministic, `${r.record} ${r.recallLimit} +${r.extra}`).toBe(true);
      expect(r.tokensSent).toBeGreaterThan(0);
      expect(r.tokensSent).toBeLessThan(r.tokensStuffed);
      expect(r.reductionFactor).toBeGreaterThan(1);
    }
    for (const name of ['northwind', 'science'] as const) {
      const d = result.base.find(
        (r) => r.record === name && r.recallLimit === RECORDS[name].defaultRecallLimit,
      )!;
      expect(d.agree, name).toBe(d.plans);
      expect(d.missedContradictions, name).toBe(0);
      expect(d.contradictions, name).toBeGreaterThan(0);
    }
    const scaled = result.scale.find((r) => r.extra === 50 && r.recallLimit === 8)!;
    expect(scaled.decisionsOnRecord).toBe(RECORDS.northwind.decisions.length + 50);
    expect(scaled.agree).toBe(scaled.plans);
    expect(scaled.missedContradictions).toBe(0);
    // A bigger record costs the stuffed arm more; the judge still reads at most recallLimit decisions.
    const small = result.scale.find((r) => r.extra === 0 && r.recallLimit === 8)!;
    expect(scaled.tokensStuffed).toBeGreaterThan(small.tokensStuffed);
    expect(scaled.reductionFactor).toBeGreaterThan(small.reductionFactor);
    expect(scaled.meanRead).toBeLessThanOrEqual(8);
    expect(failures(result)).toEqual([]);

    const report = renderMekoTokenReport(result);
    expect(report).toContain('## Results by record and recallLimit');
    expect(report).toContain('## Reduction factor against record size');
    expect(report).toContain('## Methodology');
    expect(report).toContain('chars / 4');
    expect(report).toContain('not Meko');
  }, 60_000);
});
