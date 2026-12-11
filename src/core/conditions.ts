/**
 * Numeric conditions on normalized claims.
 *
 * A policy like "transfers above $10,000 require approval" and a claim like
 * "transfers below $1,000 do not" are NOT contradictory: they speak about
 * disjoint ranges. Conditions are only ever taken from numbers that are
 * explicitly written in the source text — never invented or defaulted.
 *
 * Serialized form (stored on Proposition.condition): `amount <op> <number>`,
 * e.g. `amount > 10000`, `amount = 20000`.
 */

export type ConditionOp = '>' | '>=' | '<' | '<=' | '=';

export interface NumericCondition {
  op: ConditionOp;
  value: number;
}

const AMOUNT = String.raw`(?:[$€£]\s?)?\d[\d,]*(?:\.\d+)?\s*(?:k|m|thousand|million)?\b(?:\s*(?:usd|eur|gbp|dollars|euros|pounds))?`;

/** Parse "$10,000", "10k", "€2.5m", "25 000"-free formats into a number. Returns null if absent. */
export function parseAmount(raw: string): number | null {
  const m = raw
    .toLowerCase()
    .replace(/,/g, '')
    .match(/(\d+(?:\.\d+)?)\s*(k|m|thousand|million)?\b/);
  if (!m) return null;
  let n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  const unit = m[2];
  if (unit === 'k' || unit === 'thousand') n *= 1_000;
  if (unit === 'm' || unit === 'million') n *= 1_000_000;
  return n;
}

const CONDITION_PATTERNS: Array<{ op: ConditionOp; re: RegExp }> = [
  { op: '>=', re: new RegExp(String.raw`\b(?:at\s+least|no\s+less\s+than|>=|≥)\s*(${AMOUNT})`, 'i') },
  { op: '<=', re: new RegExp(String.raw`\b(?:at\s+most|up\s+to|no\s+more\s+than|<=|≤)\s*(${AMOUNT})`, 'i') },
  {
    op: '>',
    re: new RegExp(
      String.raw`(?:\b(?:above|over|exceeding|greater\s+than|more\s+than|in\s+excess\s+of)|>)\s*(${AMOUNT})`,
      'i',
    ),
  },
  {
    op: '<',
    re: new RegExp(String.raw`(?:\b(?:below|under|less\s+than|lower\s+than)|<)\s*(${AMOUNT})`, 'i'),
  },
  // A point amount: "a transfer of $20,000", "payment worth 5k".
  { op: '=', re: new RegExp(String.raw`\b(?:of|worth|totall?ing|for)\s+(${AMOUNT})`, 'i') },
];

export interface ExtractedCondition {
  condition: NumericCondition;
  /** The exact matched phrase, so callers can strip it from a subject. */
  phrase: string;
}

/** Extract the first explicit numeric condition from text, or null. */
export function extractCondition(text: string): ExtractedCondition | null {
  for (const { op, re } of CONDITION_PATTERNS) {
    const m = text.match(re);
    if (!m) continue;
    // Point amounts need an explicit currency marker or unit, so "for 3 teams"
    // or "of 2 reviewers" are not read as monetary amounts.
    if (op === '=' && !/[$€£]|\d\s*(?:k|m|thousand|million)\b|usd|eur|gbp/i.test(m[1]!)) continue;
    const value = parseAmount(m[1]!);
    if (value === null) continue;
    return { condition: { op, value }, phrase: m[0] };
  }
  return null;
}

export function formatCondition(c: NumericCondition): string {
  return `amount ${c.op} ${c.value}`;
}

export function parseCondition(s: string | null): NumericCondition | null {
  if (!s) return null;
  const m = s.match(/^amount\s*(>=|<=|>|<|=)\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  return { op: m[1] as ConditionOp, value: Number(m[2]) };
}

interface Interval {
  lo: number;
  loOpen: boolean;
  hi: number;
  hiOpen: boolean;
}

function toInterval(c: NumericCondition): Interval {
  switch (c.op) {
    case '>':
      return { lo: c.value, loOpen: true, hi: Infinity, hiOpen: true };
    case '>=':
      return { lo: c.value, loOpen: false, hi: Infinity, hiOpen: true };
    case '<':
      return { lo: -Infinity, loOpen: true, hi: c.value, hiOpen: true };
    case '<=':
      return { lo: -Infinity, loOpen: true, hi: c.value, hiOpen: false };
    case '=':
      return { lo: c.value, loOpen: false, hi: c.value, hiOpen: false };
  }
}

/**
 * Do two conditions describe overlapping ranges? A missing condition means
 * "unconditional", which overlaps everything. An unparseable (non-null)
 * condition returns 'unknown' so the caller can refuse to verify.
 */
export function conditionsOverlap(a: string | null, b: string | null): boolean | 'unknown' {
  if (a === null || b === null) return true;
  const ca = parseCondition(a);
  const cb = parseCondition(b);
  if (!ca || !cb) return 'unknown';
  const x = toInterval(ca);
  const y = toInterval(cb);
  const lo = Math.max(x.lo, y.lo);
  const hi = Math.min(x.hi, y.hi);
  if (lo < hi) return true;
  if (lo > hi) return false;
  // Touching at a single point: overlap only if both ends are closed there.
  const loClosed = x.lo === lo ? !x.loOpen : true;
  const loClosed2 = y.lo === lo ? !y.loOpen : true;
  const hiClosed = x.hi === hi ? !x.hiOpen : true;
  const hiClosed2 = y.hi === hi ? !y.hiOpen : true;
  return loClosed && loClosed2 && hiClosed && hiClosed2;
}

/**
 * Does `outer` cover every amount `inner` speaks about? A claim only agrees
 * with a rule when the rule applies to the whole of the claim's range: "below
 * $500" is covered by "below $1,000"; "above $10,000" is not. Unconditional
 * covers everything; nothing conditional covers an unconditional claim; an
 * unparseable condition covers nothing (agreement is never assumed).
 */
export function conditionCovers(outer: string | null, inner: string | null): boolean {
  if (outer === null) return true;
  if (inner === null) return false;
  const co = parseCondition(outer);
  const ci = parseCondition(inner);
  if (!co || !ci) return false;
  const o = toInterval(co);
  const i = toInterval(ci);
  const loOk = i.lo > o.lo || (i.lo === o.lo && (!o.loOpen || i.loOpen));
  const hiOk = i.hi < o.hi || (i.hi === o.hi && (!o.hiOpen || i.hiOpen));
  return loOk && hiOk;
}
