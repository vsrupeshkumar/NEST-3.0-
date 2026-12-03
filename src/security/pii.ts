/**
 * PII governance for evidence.
 *
 * Source text is scanned for personal data before it becomes evidence, so
 * stored findings, certificates, knowledge events and audit-linked records
 * never hold it. Each value is replaced with an equality-preserving
 * pseudonym: the same e-mail address in two statements becomes the same tag
 * (`[email:1a2b3c]`), so "owned by ana@x.io" vs "owned by bo@x.io" is still a
 * verifiable ownership contradiction, and two mentions of one person still
 * agree.
 *
 * Detection is validated, not just pattern-matched: card numbers must pass
 * Luhn, Aadhaar numbers must pass Verhoeff, IBANs must pass ISO 7064 mod 97.
 * That keeps ticket numbers, amounts and version strings from being redacted.
 *
 * Limits, stated plainly: tags are a 24-bit tenant-salted hash, not
 * encryption. They cannot be reversed, but a guess of a low-entropy value
 * (a phone number) can be confirmed by someone who knows the tenant id.
 * Names of people are not detected: that needs a model, not a pattern. IP
 * addresses are not detected either: a bare dotted-quad pattern also matches
 * four-part version numbers, and corrupting evidence is worse than missing one.
 */

export type PiiKind = 'email' | 'phone' | 'card' | 'iban' | 'aadhaar' | 'pan' | 'secret';

export interface PiiHit {
  kind: PiiKind;
  tag: string;
}

export interface PiiScan {
  text: string;
  hits: PiiHit[];
  counts: Partial<Record<PiiKind, number>>;
}

function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function luhnValid(digits: string): boolean {
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

const VERHOEFF_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const VERHOEFF_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

/** Aadhaar: 12 digits, first digit 2–9, Verhoeff checksum. */
export function aadhaarValid(digits: string): boolean {
  if (!/^[2-9]\d{11}$/.test(digits)) return false;
  let c = 0;
  const rev = digits.split('').reverse().map(Number);
  for (let i = 0; i < rev.length; i++) c = VERHOEFF_D[c]![VERHOEFF_P[i % 8]![rev[i]!]!]!;
  return c === 0;
}

/** IBAN: ISO 13616 shape and ISO 7064 mod-97 check. */
export function ibanValid(raw: string): boolean {
  const s = raw.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const v = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

interface Detector {
  kind: PiiKind;
  re: RegExp;
  /** Return the value to pseudonymize, or null to leave the match alone. */
  accept: (m: string) => string | null;
}

const DETECTORS: Detector[] = [
  // Secrets first, so a token containing digits is not half-eaten by another detector.
  {
    kind: 'secret',
    re: /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b|\bgh[pousr]_[A-Za-z0-9]{30,}\b|\bxox[abposr]-[A-Za-z0-9-]{10,}\b|\bAKIA[0-9A-Z]{16}\b|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    accept: (m) => m,
  },
  {
    kind: 'email',
    re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g,
    accept: (m) => m.toLowerCase(),
  },
  {
    kind: 'iban',
    re: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g,
    accept: (m) => (ibanValid(m) ? m.replace(/\s+/g, '').toUpperCase() : null),
  },
  {
    kind: 'card',
    re: /\b\d(?:[ -]?\d){12,18}\b/g,
    accept: (m) => {
      const d = m.replace(/[ -]/g, '');
      return luhnValid(d) ? d : null;
    },
  },
  {
    kind: 'aadhaar',
    re: /\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b/g,
    accept: (m) => {
      const d = m.replace(/[ -]/g, '');
      return aadhaarValid(d) ? d : null;
    },
  },
  {
    // Indian PAN: 5 letters, 4 digits, 1 letter; 4th letter is the holder type.
    kind: 'pan',
    re: /\b[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z]\b/g,
    accept: (m) => m,
  },
  {
    // Phone numbers need an explicit international prefix or a 10-digit
    // Indian mobile shape, so amounts, ids and dates are not caught.
    kind: 'phone',
    re: /(?<![\w+])(?:\+\d{1,3}[ -]?(?:\(?\d{1,4}\)?[ -]?){2,4}\d{2,4}|[6-9]\d{4}[ -]?\d{5})(?![\w])/g,
    accept: (m) => {
      const d = m.replace(/[^\d]/g, '');
      return d.length >= 10 && d.length <= 15 ? d : null;
    },
  },
];

/** Stable, tenant-salted pseudonym for one value. */
export function pseudonym(tenantId: string, kind: PiiKind, value: string): string {
  return `[${kind}:${(fnv1a(`${tenantId}\u0000${kind}\u0000${value}`) & 0xffffff).toString(16).padStart(6, '0')}]`;
}

/** Replace detected PII with equality-preserving pseudonyms. */
export function redactPii(text: string, tenantId: string): PiiScan {
  const hits: PiiHit[] = [];
  let out = text;
  for (const d of DETECTORS) {
    out = out.replace(d.re, (m) => {
      // Already a pseudonym from an earlier detector.
      if (/^\[[a-z]+:[0-9a-f]{6}\]$/.test(m)) return m;
      const v = d.accept(m);
      if (v === null) return m;
      const tag = pseudonym(tenantId, d.kind, v);
      hits.push({ kind: d.kind, tag });
      return tag;
    });
  }
  const counts: Partial<Record<PiiKind, number>> = {};
  for (const h of hits) counts[h.kind] = (counts[h.kind] ?? 0) + 1;
  return { text: out, hits, counts };
}
