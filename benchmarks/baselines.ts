/**
 * Approach-class baselines for the contradiction benchmark.
 *
 * We cannot run a competitor's product on our labels, so we implement the
 * APPROACH each class of tool takes and run it on the same scenarios as the
 * engine. These are not the vendors' code; every result is labeled as an
 * approach-class baseline.
 *
 *  - keyword-negation   — rule engines and "flag if it says not" checks.
 *  - similarity-polarity — retrieval tools that find the most similar stored
 *    knowledge and compare polarity / numbers (the class Anchor-style
 *    "check new work against stored decisions" and RAG answerers fall in).
 *    Its similarity threshold is TUNED on the dev split, then frozen.
 *
 * Fairness rules: baselines see the same text, are permission-aware (a
 * restricted record is dropped, as vendors say they enforce permissions at
 * query time), and are not penalized for ignoring staleness — the engine is,
 * by design, which costs it recall on the stale template.
 */
import type { Scenario } from './harness';

const STOP = new Set([
  'the',
  'a',
  'an',
  'this',
  'that',
  'these',
  'those',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'by',
  'of',
  'for',
  'to',
  'in',
  'on',
  'and',
  'or',
  'with',
  'from',
  'has',
  'have',
  'had',
  'it',
  'its',
  'our',
  'we',
  'all',
  'any',
  'does',
  'do',
  'did',
  'will',
  'should',
  'must',
  'can',
]);
const NEGATOR = /\b(?:not|no|never|nor|cannot|without|none)\b|n['’]t\b/gi;

export function tokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/n['’]t\b/g, ' not')
      .split(/[^a-z0-9@$]+/)
      .filter((w) => w.length > 2 && !STOP.has(w) && w !== 'not')
      .map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)),
  );
}

function negationParity(text: string): number {
  return (text.match(NEGATOR) ?? []).length % 2;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

/** Numbers and @handles a sentence states, normalized ("$10k" → 10000). */
function values(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/[$€£]?\s?(\d[\d,]*(?:\.\d+)?)\s*(k|m)?\b/gi)) {
    let n = Number(m[1]!.replace(/,/g, ''));
    if (m[2]?.toLowerCase() === 'k') n *= 1000;
    if (m[2]?.toLowerCase() === 'm') n *= 1_000_000;
    out.push(String(n));
  }
  for (const m of text.matchAll(/@([\w.-]+)/g)) out.push(`@${m[1]!.toLowerCase()}`);
  return out;
}

/** Both sides visible to the reader (permission-aware), or null. */
function sides(s: Scenario): [string, string] | null {
  if (s.restricted) return null;
  if (!s.policy || !s.implementation) return null;
  return [s.policy, s.implementation];
}

export interface Baseline {
  id: string;
  name: string;
  emulates: string;
  predict: (s: Scenario, threshold: number) => boolean;
  /** Candidate thresholds for dev-split tuning; a single value means "not tuned". */
  grid: number[];
}

export const BASELINES: Baseline[] = [
  {
    id: 'keyword-negation',
    name: 'Keyword negation',
    emulates: 'rule engines / "flag if one side says not" checks',
    grid: [2],
    predict: (s, minOverlap) => {
      const p = sides(s);
      if (!p) return false;
      const [a, b] = p;
      let overlap = 0;
      const tb = tokens(b);
      for (const t of tokens(a)) if (tb.has(t)) overlap += 1;
      return overlap >= minOverlap && negationParity(a) !== negationParity(b);
    },
  },
  {
    id: 'similarity-polarity',
    name: 'Similarity + polarity + value',
    emulates: 'retrieval tools that compare new work to the most similar stored decision',
    grid: [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5],
    predict: (s, tau) => {
      const p = sides(s);
      if (!p) return false;
      const [a, b] = p;
      if (jaccard(tokens(a), tokens(b)) < tau) return false;
      if (negationParity(a) !== negationParity(b)) return true;
      const va = values(a);
      const vb = values(b);
      return va.length > 0 && vb.length > 0 && va.join('|') !== vb.join('|');
    },
  },
];
