import { describe, expect, it } from 'vitest';
import { clashLabel, contrast, daysBetween, tokenize } from '../../src/frontend/live/contrast';

const marked = (ts: { text: string; differs: boolean }[]) => ts.filter((t) => t.differs).map((t) => t.text);

describe('contrast lens', () => {
  it('marks exactly the words that differ', () => {
    const c = contrast(
      'High-value transfers require approval from the controller before release.',
      'High-value transfers do not require approval from the controller.',
    );
    expect(marked(c.left)).toEqual(['before', 'release.']);
    expect(marked(c.right)).toEqual(['do', 'not']);
    // Re-joins to the original text.
    expect(c.right.map((t) => t.text).join(' ')).toBe(
      'High-value transfers do not require approval from the controller.',
    );
  });

  it('ignores case and trailing punctuation when matching', () => {
    const c = contrast('Owner: Platform team.', 'owner platform TEAM');
    expect(marked(c.left)).toEqual([]);
    expect(marked(c.right)).toEqual([]);
    expect(c.overlap).toBe(1);
  });

  it('keeps amounts apart', () => {
    const c = contrast('Threshold: $10k for refunds', 'Threshold: $25k for refunds');
    expect(marked(c.left)).toEqual(['$10k']);
    expect(marked(c.right)).toEqual(['$25k']);
  });

  it('handles empty text and measures overlap', () => {
    expect(contrast('', '')).toEqual({ left: [], right: [], overlap: 1 });
    const c = contrast('a b c d', 'a b x y');
    expect(c.overlap).toBe(0.5);
    expect(tokenize('  two   words ')).toEqual(['two', 'words']);
  });

  it('is deterministic', () => {
    const a = 'Refunds over $500 require finance approval.';
    const b = 'Refunds over $500 need no finance approval.';
    expect(contrast(a, b)).toEqual(contrast(a, b));
  });

  it('labels clashes and measures the gap in days', () => {
    expect(clashLabel('opposing_polarity', 'true', 'false')).toBe('yes vs no');
    expect(clashLabel('distinct_owner', 'core team', 'platform team')).toBe('core team vs platform team');
    expect(daysBetween('2026-10-02T00:00:00Z', '2026-11-30T00:00:00Z')).toBe(59);
    expect(daysBetween('2026-11-30T00:00:00Z', '2026-10-02T00:00:00Z')).toBe(0);
    expect(daysBetween('nope', '2026-10-02')).toBe(0);
  });
});
