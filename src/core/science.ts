/**
 * The science vocabulary: claims about settled and unsettled questions in
 * mathematics and physics, read with the same caution as the team vocabulary.
 *
 *   value:value           "The value of the Planck constant is 6.626 070 15 × 10⁻³⁴ J s."
 *   value:number          "There are 52 known Mersenne primes."
 *   value:status          "Fermat's Last Theorem was proved by Andrew Wiles."
 *   value:definition      "The kilogram is defined by the Planck constant."
 *   value:classification  "Pluto is a dwarf planet."
 *
 * Every vocabulary is closed: a status is proved, open, disproved or
 * independent of ZFC; a unit's definition is one of the bases it has
 * actually had; a value is a number with an SI unit. Anything else yields no
 * claim, which can never become a conflict.
 *
 * Tense matters. "Pluto was a planet" is history, not a claim about today,
 * so it yields nothing; "the conjecture was proved in 2003" says it is proved
 * now. A sentence that limits itself in time ("until 2019", "no longer",
 * "formerly") yields nothing either.
 *
 * Subjects are canonical: accents folded ("Poincaré" = "Poincare"), the
 * British and American spellings of colour joined, and generic head nouns
 * dropped, so "the Planck constant" and "Planck's constant" are one subject
 * and "the Planck constant" and "the Boltzmann constant" are two.
 */
import { NUMBER_WORD, formatQuantity, parseQuantity, type Quantity } from './quantity';

export interface ScienceClaim {
  /** Canonical subject; empty when the sentence names nothing specific. */
  subject: string;
  predicate: 'value:value' | 'value:number' | 'value:status' | 'value:definition' | 'value:classification';
  object: string;
  quantity?: Quantity;
}

/** Accents folded, Unicode minus and thin spaces made plain. Superscripts are kept. */
export function foldScience(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/−/g, '-')
    .replace(/[\u00a0\u2009\u202f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const FUNCTION_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'its',
  'this',
  'that',
  'these',
  'those',
  'our',
  'their',
  'all',
  'any',
  'every',
  'each',
  'some',
  'are',
  'was',
  'were',
]);

/** Head nouns that name a kind of thing, not which one: "the Planck constant" is about Planck's. */
export const GENERIC_SUBJECT_WORDS: ReadonlySet<string> = new Set([
  'theorem',
  'conjecture',
  'hypothesis',
  'problem',
  'question',
  'constant',
  'number',
  'value',
  'law',
  'principle',
  'equation',
  'definition',
  'status',
  'unit',
]);

const singular = (w: string): string =>
  w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;

/** "Fermat's Last Theorem" → "fermat last"; "the four-color theorem" → "four color". */
export function scienceSubject(raw: string): string {
  return foldScience(raw)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !FUNCTION_WORDS.has(t) && !GENERIC_SUBJECT_WORDS.has(singular(t)))
    .map((t) => (t === 'colour' ? 'color' : t))
    .join(' ');
}

/** A clause boundary before the subject: "As of 2024, the Riemann hypothesis …" is about the hypothesis. */
const CLAUSE =
  /[,;:—–]|\b(?:and|but|or|so|because|while|which|whereas|although|though|however|since|if|when|yes|no)\b/gi;
function lastClause(text: string): string {
  let end = -1;
  for (const m of text.matchAll(CLAUSE)) end = (m.index ?? 0) + m[0].length;
  return end >= 0 ? text.slice(end) : text;
}

const NEGATED = /\b(?:not|never|nor|no)\b/i;
/** A claim that dates itself out of the present is history, not a claim about today. */
const HISTORICAL =
  /\b(?:until|formerly|used\s+to|no\s+longer|previously|once\s+was|was\s+once|prior\s+to)\b/i;
/** Trailing time or attribution phrases that are not part of a subject or value. */
const TRAILING_TIME = /,?\s+(?:since|as\s+of|in|from|by|according\s+to|after|on)\b.*$/i;
const TRAILING_NOTE = /\s*\((?!\s*exact\s*\))[^)]*[A-Za-z][^)]*\)\s*$/;

// --- Status ---------------------------------------------------------------

const SETTLED = String.raw`(?:proved|proven|solved|disproved|disproven|refuted|independent\s+of\s+(?:the\s+)?(?:zfc|zermelo[-\s]fraenkel(?:\s+set\s+theory)?)(?:\s+axioms)?|undecidable\s+in\s+zfc)`;
const UNSETTLED = String.raw`(?:open|unsolved|unproved|unproven|unresolved|unsettled)`;
const STATUS_REST = /^(?:,?\s+(?:by|in|since|as\s+of|from|through|via|using|with|after|on|at|for)\b.*)?$/i;

function canonicalStatus(word: string): string | null {
  const w = word.toLowerCase().replace(/\s+/g, ' ');
  if (/^(?:proved|proven|solved)$/.test(w)) return 'proved';
  if (/^(?:disproved|disproven|refuted)$/.test(w)) return 'disproved';
  if (/^(?:open|unsolved|unproved|unproven|unresolved|unsettled)$/.test(w)) return 'open';
  if (/^(?:independent|undecidable)\b/.test(w)) return 'independent of zfc';
  return null;
}

const STATUS_PATTERNS: RegExp[] = [
  // "The status of the abc conjecture is open."
  new RegExp(
    String.raw`^(?:the\s+)?status\s+of\s+(?<subj>.+?)\s+(?:is|remains)\s+(?:still\s+|now\s+)?(?<status>${SETTLED}|${UNSETTLED})(?<rest>.*)$`,
    'i',
  ),
  // Settled: perfective tenses say it is settled now ("was proved in 1995").
  new RegExp(
    String.raw`^(?<subj>.+?)\s+(?:is|are|was|were|has\s+been|have\s+been|had\s+been|is\s+now|has\s+now\s+been|has\s+since\s+been|was\s+finally|has\s+finally\s+been|was\s+eventually|(?:was|were|has\s+been|have\s+been|is)\s+(?:shown|proved|proven|known)\s+to\s+be)\s+(?:(?:fully|completely|rigorously|formally|finally|now|already)\s+)?(?<status>${SETTLED})(?<rest>.*)$`,
    'i',
  ),
  // Unsettled: only the present says it is open now ("was open" is history).
  new RegExp(
    String.raw`^(?<subj>.+?)\s+(?:is|are|remains|remain|has\s+been|have\s+been|has\s+remained|stays)\s+(?:(?:still|currently|now)\s+)?(?:an?\s+)?(?<status>${UNSETTLED})(?:\s+(?:problem|question|conjecture))?(?<rest>.*)$`,
    'i',
  ),
];

// --- Unit definitions -----------------------------------------------------

const DEFINITION =
  /^(?:the\s+)?(?:si\s+)?(?<unit>kilogram|kilogramme|metre|meter|second)\s+(?:is|is\s+now|has\s+been|is\s+currently)\s+(?:now\s+|currently\s+)?(?:re)?defined\s+(?:by|in\s+terms\s+of|using|via|through|as|from|with\s+reference\s+to)\s+(?<val>.+)$/i;

/** What each unit has been defined by, as closed keyword families. */
const DEFINITION_BASES: Record<string, Array<[RegExp, string]>> = {
  kilogram: [
    [/\bplanck\b/i, 'the planck constant'],
    [
      /\b(?:prototype|ipk|platinum|iridium|grand\s+k|cylinder|artefact|artifact)\b/i,
      'the international prototype of the kilogram',
    ],
  ],
  metre: [
    [/\blight\b/i, 'the speed of light'],
    [/\bkrypton\b/i, 'krypton-86 radiation'],
    [/\b(?:prototype|bar|platinum|iridium|artefact|artifact)\b/i, 'the international prototype of the metre'],
    [/\b(?:meridian|north\s+pole|equator|quadrant)\b/i, "a fraction of the earth's meridian"],
  ],
  second: [
    [/\b(?:caesium|cesium)\b/i, 'the caesium-133 transition'],
    [/\b(?:tropical\s+year|ephemeris)\b/i, 'the tropical year 1900'],
    [/\b(?:solar\s+day|mean\s+solar|86\s*400|rotation)\b/i, 'the mean solar day'],
  ],
};

// --- Classification -------------------------------------------------------

const CLASSIFICATION =
  /^(?<subj>.+?)\s+(?:is|is\s+now|remains|is\s+still|is\s+officially|has\s+been\s+(?:re)?classified\s+as|was\s+reclassified\s+as|is\s+(?:re)?classified\s+as|has\s+been\s+designated(?:\s+as)?)\s+(?:(?:now|officially|still)\s+)?(?:(?:a|an|one)\s+|the\s+(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|largest|smallest)\s+)?(?<cls>dwarf\s+planet|planet|moon|comet|star)\b(?<rest>.*)$/i;
const CLASSIFICATION_REST = /^(?:,?\s+(?:since|from|in|by|of|orbiting|under)\b.*)?$/i;

// --- Values and counts ----------------------------------------------------

const VALUE_OF =
  /^(?:the\s+)?(?:(?:currently|accepted|recommended|current|measured|defined|exact|best|present|known|official)\s+)*(?<attr>value|number|count)\s+of\s+(?<subj>.+?)\s+(?:is|equals|=|is\s+now|is\s+currently|stands\s+at|is\s+still)\s+(?<val>.+)$/i;
const THERE_ARE = new RegExp(
  String.raw`^there\s+(?:are|is)\s+(?:(?:now|currently|exactly|only|still|precisely)\s+)*(?<val>\d+|${NUMBER_WORD})\s+(?<subj>.+)$`,
  'i',
);
const HAS_COUNT = new RegExp(
  String.raw`^(?<owner>.+?)\s+(?:has|contains|now\s+has)\s+(?:(?:now|currently|exactly|only|still|precisely)\s+)*(?<val>\d+|${NUMBER_WORD})\s+(?<subj>[a-z]+)$`,
  'i',
);
const IS_QUANTITY = /^(?<subj>.+?)\s+(?:is|equals|=|is\s+now|is\s+currently)\s+(?<val>.+)$/i;

function quantityOf(raw: string, exact: boolean): Quantity | null {
  const val = raw.replace(TRAILING_NOTE, '').replace(TRAILING_TIME, '').trim();
  return parseQuantity(val, { exact });
}

const valueClaim = (
  subject: string,
  predicate: 'value:value' | 'value:number',
  q: Quantity,
): ScienceClaim => ({
  subject,
  predicate,
  object: formatQuantity(q),
  quantity: q,
});

/**
 * Read one sentence (already normalized for matching) in the science
 * vocabulary. At most one claim per sentence, as in the team vocabulary.
 */
export function matchScienceClaim(sentence: string): ScienceClaim | null {
  const s = foldScience(sentence);
  if (HISTORICAL.test(s)) return null;

  let m = s.match(VALUE_OF);
  if (m?.groups) {
    const counted = m.groups.attr!.toLowerCase() !== 'value';
    const q = quantityOf(m.groups.val!, counted);
    const subject = scienceSubject(lastClause(m.groups.subj!).replace(TRAILING_TIME, ''));
    if (q && !NEGATED.test(m.groups.subj!))
      return valueClaim(subject, counted ? 'value:number' : 'value:value', q);
  }

  m = s.match(THERE_ARE);
  if (m?.groups) {
    const q = parseQuantity(m.groups.val!, { exact: true });
    if (q) return valueClaim(scienceSubject(m.groups.subj!.replace(TRAILING_TIME, '')), 'value:number', q);
  }

  m = s.match(HAS_COUNT);
  if (m?.groups && !NEGATED.test(m.groups.owner!)) {
    const q = parseQuantity(m.groups.val!, { exact: true });
    const subject = scienceSubject(`${m.groups.subj!} ${lastClause(m.groups.owner!)}`);
    if (q) return valueClaim(subject, 'value:number', q);
  }

  for (const re of STATUS_PATTERNS) {
    m = s.match(re);
    if (!m?.groups || !STATUS_REST.test(m.groups.rest ?? '') || NEGATED.test(m.groups.subj!)) continue;
    const status = canonicalStatus(m.groups.status!);
    if (status)
      return {
        subject: scienceSubject(lastClause(m.groups.subj!)),
        predicate: 'value:status',
        object: status,
      };
  }

  m = s.match(DEFINITION);
  if (m?.groups) {
    const unit = m.groups
      .unit!.toLowerCase()
      .replace(/^meter$/, 'metre')
      .replace(/^kilogramme$/, 'kilogram');
    const bases = (DEFINITION_BASES[unit] ?? []).filter(([re]) => re.test(m!.groups!.val!));
    // Exactly one basis, or the sentence is ambiguous and says nothing.
    if (bases.length === 1) return { subject: unit, predicate: 'value:definition', object: bases[0]![1] };
    return null;
  }

  m = s.match(CLASSIFICATION);
  if (m?.groups && CLASSIFICATION_REST.test(m.groups.rest ?? '') && !NEGATED.test(m.groups.subj!)) {
    return {
      subject: scienceSubject(lastClause(m.groups.subj!)),
      predicate: 'value:classification',
      object: m.groups.cls!.toLowerCase().replace(/\s+/g, ' '),
    };
  }

  m = s.match(IS_QUANTITY);
  if (m?.groups && !NEGATED.test(m.groups.subj!)) {
    const q = quantityOf(m.groups.val!, false);
    // A bare number with no unit says too little to hold against anything.
    if (q && q.unit) return valueClaim(scienceSubject(lastClause(m.groups.subj!)), 'value:value', q);
  }
  return null;
}
