/**
 * Quantities for the science vocabulary: a number, the precision it states,
 * and its unit.
 *
 * Two values are compared at the precision both sides support. "6.626 ×
 * 10⁻³⁴ J s" states four significant figures, so it agrees with the exact
 * value 6.626 070 15 × 10⁻³⁴ J s; CODATA 2014's 6.626 070 040 × 10⁻³⁴ J s
 * states ten, and does not. A defined value or a count is exact: it is padded
 * with zeros, never rounded, so a measured value that differs in its last
 * stated digit is a different value.
 *
 * Different units never compare: the court refuses to guess a conversion, and
 * a pair it cannot compare is never a conflict. Units come from a closed list
 * of SI symbols and prefixes, so a sentence like "150 years old" is not a
 * quantity at all.
 */

export interface Quantity {
  /** Significant digits without leading zeros: "662607015" for 6.626 070 15 × 10⁻³⁴. "0" for zero. */
  digits: string;
  /** Power of ten of the first digit: 6.626 070 15 × 10⁻³⁴ has exponent −34, 67.4 has 1. */
  exponent: number;
  /** Canonical unit: SI symbols joined by "·", powers as "^-1" ("J·K^-1"). Empty when none is stated. */
  unit: string;
  negative: boolean;
  /** A defined value or a count: no uncertainty, any number of zeros may follow its digits. */
  exact: boolean;
}

export type QuantityComparison = 'same' | 'different' | 'incomparable';

const SUPERSCRIPT: Record<string, string> = {
  '⁰': '0',
  '¹': '1',
  '²': '2',
  '³': '3',
  '⁴': '4',
  '⁵': '5',
  '⁶': '6',
  '⁷': '7',
  '⁸': '8',
  '⁹': '9',
  '⁻': '-',
  '⁺': '+',
};
const fromSuperscript = (s: string): string => [...s].map((c) => SUPERSCRIPT[c] ?? c).join('');

/** SI base and derived units, and the few non-SI units physics states values in. */
const UNIT_SYMBOLS = new Set([
  'm',
  'g',
  's',
  'A',
  'K',
  'mol',
  'cd',
  'Hz',
  'N',
  'Pa',
  'J',
  'W',
  'C',
  'V',
  'F',
  'Ω',
  'S',
  'Wb',
  'T',
  'H',
  'lm',
  'lx',
  'Bq',
  'Gy',
  'Sv',
  'kat',
  'eV',
  'pc',
  'L',
  'rad',
  'sr',
  'au',
  'ly',
  'yr',
  'min',
  'h',
  'd',
  'Da',
]);
const PREFIXES = [
  'da',
  'Y',
  'Z',
  'E',
  'P',
  'T',
  'G',
  'M',
  'k',
  'h',
  'd',
  'c',
  'm',
  'µ',
  'μ',
  'u',
  'n',
  'p',
  'f',
  'a',
  'z',
  'y',
];

/** A unit symbol from the closed list, bare or with one SI prefix ("km", "Mpc", "MeV"). */
function isUnitSymbol(sym: string): boolean {
  if (UNIT_SYMBOLS.has(sym)) return true;
  return PREFIXES.some(
    (p) => sym.length > p.length && sym.startsWith(p) && UNIT_SYMBOLS.has(sym.slice(p.length)),
  );
}

const UNIT_TOKEN = /^(?<sym>[A-Za-zΩµμ]+)(?:\^(?<pow>[+-]?\d+)|(?<sup>[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+)|(?<bare>-?\d+))?$/;

/**
 * Canonical unit for "J s", "J·s", "J/K", "J K⁻¹", "km/s/Mpc", or null when the
 * text is not a unit. Everything after a "/" is in the denominator.
 */
export function parseUnit(raw: string): string | null {
  const text = raw.trim();
  if (!text) return '';
  const factors: string[] = [];
  const segments = text.split('/');
  for (let i = 0; i < segments.length; i++) {
    const tokens = segments[i]!.split(/[\s·⋅*]+/).filter(Boolean);
    if (tokens.length === 0) return null;
    for (const token of tokens) {
      const m = token.match(UNIT_TOKEN);
      if (!m?.groups || !isUnitSymbol(m.groups.sym!)) return null;
      const stated = m.groups.pow ?? (m.groups.sup ? fromSuperscript(m.groups.sup) : m.groups.bare) ?? '1';
      const power = Number(stated) * (i > 0 ? -1 : 1);
      if (!Number.isInteger(power) || power === 0) return null;
      factors.push(power === 1 ? m.groups.sym! : `${m.groups.sym!}^${power}`);
    }
  }
  return factors.join('·');
}

/** Order-free key, so "J·K^-1" and "K^-1·J" are the same unit. */
const unitKey = (unit: string): string => unit.split('·').filter(Boolean).sort().join('·');

const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

/** Regex source for a count in words, "nine" to "ninety-nine". */
export const NUMBER_WORD = String.raw`(?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[-\s](?:one|two|three|four|five|six|seven|eight|nine))?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)`;

/** "fifty-two" → 52; null when the words are not a number. */
export function numberFromWords(text: string): number | null {
  const parts = text
    .toLowerCase()
    .trim()
    .split(/[-\s]+/);
  if (parts.length === 0 || parts.length > 2) return null;
  let total = 0;
  for (const [i, part] of parts.entries()) {
    const n = NUMBER_WORDS[part];
    if (n === undefined) return null;
    if (parts.length === 2 && (i === 0 ? n < 20 || n % 10 !== 0 : n === 0 || n > 9)) return null;
    total += n;
  }
  return total;
}

const SPACE = String.raw`[ \u00a0\u2009\u202f]`;
const QUALIFIER = /^(?:(?<exactly>exactly)|about|approximately|approx\.?|around|roughly|nearly|≈|~)\s*/i;
const TRAILING_EXACT = /\s*(?:\(\s*exact\s*\)|exactly)$/i;
const NUMBER = new RegExp(
  String.raw`^(?<sign>[+-])?(?<int>\d+(?:${SPACE}\d{3})*)(?:\.(?<frac>\d+(?:${SPACE}\d{1,3})*))?`,
);
const UNCERTAINTY = /^\s*(?:\(\s*\d+(?:\.\d+)?\s*\)|(?:±|\+\/-|\+-)\s*\d+(?:\.\d+)?)/;
const E_NOTATION = /^\s*[eE](?<pow>[+-]?\d+)/;
const TIMES_TEN = /^\s*(?:×|x|\*)\s*10\s*(?:\^\s*(?<pow>[+-]?\d+)|(?<sup>[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+))/;

/**
 * Parse "6.626 070 15 × 10⁻³⁴ J s", "6.62607015e-34 J·s", "exactly 9 192 631
 * 770 Hz", "67.4 ± 0.5 km/s/Mpc" or "52". Null when the text is not a
 * number with an optional unit, and nothing else. A stated uncertainty is
 * read past: the court compares stated digits, not error bars.
 */
export function parseQuantity(raw: string, opts: { exact?: boolean } = {}): Quantity | null {
  let s = raw
    .replace(/−/g, '-')
    .replace(/[\u00a0\u2009\u202f]/g, ' ')
    .trim()
    .replace(/[.!]+$/, '')
    .trim();
  let exact = !!opts.exact;
  const q = s.match(QUALIFIER);
  if (q) {
    if (q.groups?.exactly) exact = true;
    s = s.slice(q[0].length);
  }
  if (TRAILING_EXACT.test(s)) {
    exact = true;
    s = s.replace(TRAILING_EXACT, '');
  }

  const word = s.match(new RegExp(String.raw`^(?<w>${NUMBER_WORD})\b`, 'i'));
  let intPart: string;
  let fracPart: string | undefined;
  let negative = false;
  if (word?.groups?.w) {
    const n = numberFromWords(word.groups.w);
    if (n === null) return null;
    intPart = String(n);
    exact = true; // a count in words is a count
    s = s.slice(word[0].length);
  } else {
    const m = s.match(NUMBER);
    if (!m?.groups) return null;
    negative = m.groups.sign === '-';
    intPart = m.groups.int!.replace(/\s/g, '');
    fracPart = m.groups.frac?.replace(/\s/g, '');
    s = s.slice(m[0].length);
  }

  const u = s.match(UNCERTAINTY);
  if (u) s = s.slice(u[0].length);
  let power = 0;
  const e = s.match(E_NOTATION) ?? s.match(TIMES_TEN);
  if (e?.groups) {
    power = Number(e.groups.pow ?? fromSuperscript(e.groups.sup ?? ''));
    if (!Number.isInteger(power)) return null;
    s = s.slice(e[0].length);
  }
  const unit = parseUnit(s);
  if (unit === null) return null;

  const all = intPart + (fracPart ?? '');
  const leading = all.length - all.replace(/^0+/, '').length;
  let digits = all.slice(leading);
  if (!digits || /^0+$/.test(digits)) return { digits: '0', exponent: 0, unit, negative: false, exact };
  const exponent = intPart.length - 1 - leading + power;
  // Trailing zeros carry no precision in an exact value, nor in an integer
  // written without a decimal point ("500" states one significant figure).
  if (exact || fracPart === undefined) digits = digits.replace(/0+$/, '') || '0';
  return { digits, exponent, unit, negative, exact };
}

/** Round (half up) or pad digits to `n` significant figures. */
function toFigures(digits: string, exponent: number, n: number): { digits: string; exponent: number } {
  if (digits.length <= n) return { digits: digits.padEnd(n, '0'), exponent };
  const kept = digits.slice(0, n).split('').map(Number);
  if (Number(digits[n]) >= 5) {
    let i = n - 1;
    while (i >= 0) {
      if (kept[i]! < 9) {
        kept[i] = kept[i]! + 1;
        break;
      }
      kept[i] = 0;
      i -= 1;
    }
    if (i < 0) return { digits: `1${'0'.repeat(n - 1)}`, exponent: exponent + 1 };
  }
  return { digits: kept.join(''), exponent };
}

/**
 * Do two quantities state the same value? Exact against exact must be equal;
 * exact against measured is compared at the measured value's precision; two
 * measured values at the coarser of the two.
 */
export function compareQuantities(a: Quantity, b: Quantity): QuantityComparison {
  if (unitKey(a.unit) !== unitKey(b.unit)) return 'incomparable';
  const zeroA = a.digits === '0';
  const zeroB = b.digits === '0';
  if (zeroA || zeroB) return zeroA && zeroB ? 'same' : 'different';
  if (a.negative !== b.negative) return 'different';
  let n: number;
  if (a.exact && b.exact) return a.digits === b.digits && a.exponent === b.exponent ? 'same' : 'different';
  if (a.exact) n = b.digits.length;
  else if (b.exact) n = a.digits.length;
  else n = Math.min(a.digits.length, b.digits.length);
  const ra = toFigures(a.digits, a.exponent, n);
  const rb = toFigures(b.digits, b.exponent, n);
  return ra.digits === rb.digits && ra.exponent === rb.exponent ? 'same' : 'different';
}

/** "6.62607015e-34 J·s", "67.4 km·s^-1·Mpc^-1", "52": readable and canonical. */
export function formatQuantity(q: Quantity): string {
  const sign = q.negative ? '-' : '';
  let number: string;
  if (q.digits === '0') number = '0';
  else if (q.exponent >= -4 && q.exponent <= 15) {
    if (q.exponent < 0) number = `0.${'0'.repeat(-q.exponent - 1)}${q.digits}`;
    else if (q.digits.length <= q.exponent + 1) number = q.digits.padEnd(q.exponent + 1, '0');
    else number = `${q.digits.slice(0, q.exponent + 1)}.${q.digits.slice(q.exponent + 1)}`;
  } else {
    const mantissa = q.digits.length > 1 ? `${q.digits[0]}.${q.digits.slice(1)}` : q.digits;
    number = `${mantissa}e${q.exponent}`;
  }
  return `${sign}${number}${q.unit ? ` ${q.unit}` : ''}`;
}
