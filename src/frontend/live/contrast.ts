/**
 * Contrast lens: line two clashing statements up word by word and mark
 * exactly the words that differ. A longest-common-subsequence over word
 * tokens; the words both statements share are context, the rest is the clash.
 * Pure and deterministic, so the same pair always reads the same way.
 */

export interface ContrastToken {
  text: string;
  /** True when this word is not part of what both statements share. */
  differs: boolean;
}

export interface Contrast {
  left: ContrastToken[];
  right: ContrastToken[];
  /** Share of words the two statements have in common, 0..1. */
  overlap: number;
}

/** Words and the punctuation glued to them, so the text re-joins exactly with spaces. */
export function tokenize(s: string): string[] {
  return s.trim().split(/\s+/).filter(Boolean);
}

/** Comparison key: case- and punctuation-insensitive, so "Approval." matches "approval". */
const norm = (w: string) => w.toLowerCase().replace(/^[^\p{L}\p{N}$]+|[^\p{L}\p{N}%]+$/gu, '');

/** Statements are short; past this, compare only the first words (stays O(n·m) small). */
const MAX_WORDS = 160;

export function contrast(a: string, b: string): Contrast {
  const ta = tokenize(a).slice(0, MAX_WORDS);
  const tb = tokenize(b).slice(0, MAX_WORDS);
  const na = ta.map(norm);
  const nb = tb.map(norm);
  // lcs[i][j]: length of the LCS of na[i..] and nb[j..].
  const lcs: number[][] = Array.from({ length: na.length + 1 }, () =>
    new Array<number>(nb.length + 1).fill(0),
  );
  for (let i = na.length - 1; i >= 0; i--)
    for (let j = nb.length - 1; j >= 0; j--)
      lcs[i]![j] =
        na[i] === nb[j] && na[i] !== ''
          ? lcs[i + 1]![j + 1]! + 1
          : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const keepA = new Array<boolean>(na.length).fill(false);
  const keepB = new Array<boolean>(nb.length).fill(false);
  let i = 0;
  let j = 0;
  while (i < na.length && j < nb.length) {
    if (na[i] === nb[j] && na[i] !== '') {
      keepA[i] = true;
      keepB[j] = true;
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) i++;
    else j++;
  }
  const shared = keepA.filter(Boolean).length;
  const longest = Math.max(na.length, nb.length);
  return {
    left: ta.map((text, k) => ({ text, differs: !keepA[k] })),
    right: tb.map((text, k) => ({ text, differs: !keepB[k] })),
    overlap: longest ? shared / longest : 1,
  };
}

/** Plain words for why two facts clash, from the graph's conflict rule. */
export function clashLabel(rule: string, a: string, b: string): string {
  if (rule === 'opposing_polarity') {
    const yes = (v: string) => v === 'true';
    return `${yes(a) ? 'yes' : 'no'} vs ${yes(b) ? 'yes' : 'no'}`;
  }
  if (rule === 'distinct_owner') return `${a} vs ${b}`;
  return `${a} vs ${b}`;
}

/** Whole days from one ISO time to another (never negative). */
export function daysBetween(fromIso: string, toIso: string): number {
  const d = (Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000;
  return Number.isFinite(d) ? Math.max(0, Math.round(d)) : 0;
}
