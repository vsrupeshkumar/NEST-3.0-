import { describe, expect, it } from 'vitest';
import { SCIENCE_PLANS, SCIENCE_RECORD } from '../../benchmarks/science-set';
import { matchScienceClaim } from '../../src/core/science';

/** The pipeline drops sentence-final punctuation before matching (normalizer.ts). */
const forMatching = (s: string): string => s.replace(/[.!]+\s*$/, '').trim();
const ISO_PARTIAL = /^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/;

describe('science set', () => {
  it.each(SCIENCE_RECORD.map((d) => [d.id, d.text]))('record %s reads as a science claim', (_id, text) => {
    expect(matchScienceClaim(forMatching(text))).not.toBeNull();
  });

  it.each(SCIENCE_PLANS.map((p) => [p.id, p.text]))('plan %s reads as a science claim', (_id, text) => {
    expect(matchScienceClaim(forMatching(text))).not.toBeNull();
  });

  it('has unique ids', () => {
    const ids = [...SCIENCE_RECORD, ...SCIENCE_PLANS].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has well-formed, ordered dates and a citation on every decision', () => {
    for (const d of SCIENCE_RECORD) {
      expect(d.cite.trim(), d.id).not.toBe('');
      if (d.from) expect(d.from, d.id).toMatch(ISO_PARTIAL);
      if (d.until) expect(d.until, d.id).toMatch(ISO_PARTIAL);
      if (d.from && d.until) expect(d.from < d.until, d.id).toBe(true);
    }
  });

  it('labels every plan', () => {
    for (const p of SCIENCE_PLANS) expect(p.expected, p.id).toBeDefined();
  });
});
