/**
 * Reads a narrative into facts. Every fact keeps where it stands in the text, so whatever is made of it later can
 * be quoted word for word, and the circumstances it was said in: denied, long ago, about a relative, only planned.
 */
import { eventsIn } from './lexicon';
import type { Action, Outcome, SafetyCase, Sex } from './types';

export interface Span {
  start: number;
  end: number;
}
export interface Sentence extends Span {
  text: string;
}
/** Why a phrase may not mean what it seems to. Each is one line of defence for the challenger. */
export type Doubt =
  'denied' | 'past' | 'relative' | 'planned' | 'asked' | 'general' | 'part' | 'other' | 'unsure';
export interface Said extends Span {
  doubts: Doubt[];
}

const SHORT =
  /(?:\b(?:Dr|Mr|Mrs|Ms|Prof|St|approx|vs|e\.g|i\.e|b\.i\.d|b\.d|o\.d|t\.d\.s|q\.d|p\.o|No|Hx|C|temp)|\b[A-Z])\.$/i;

export function sentencesOf(text: string): Sentence[] {
  const out: Sentence[] = [];
  let from = 0;
  const push = (to: number): void => {
    const raw = text.slice(from, to);
    const lead = raw.length - raw.trimStart().length;
    if (raw.trim()) out.push({ start: from + lead, end: from + raw.trimEnd().length, text: raw.trim() });
    from = to;
  };
  for (const m of text.matchAll(/[.!?]+['"’”)]*(?=\s+\S)|\n+/g)) {
    const to = m.index + m[0].length;
    if (m[0].startsWith('.') && SHORT.test(text.slice(from, m.index + 1))) continue;
    push(to);
  }
  push(text.length);
  return out;
}

const RELATIVE =
  'father|mother|brother|sister|uncle|aunt|cousin|grandfather|grandmother|granny|son|daughter|wife|husband|neighbour|friend|partner|dad|mum|mom|parents?';
/** Is the patient themself a relative of whoever is reporting ("about her mother, 70")? */
function patientIsRelative(text: string): Set<string> {
  const own = new Set<string>();
  const re = new RegExp(
    `(?:about|for|regarding|behalf of)\\s+(?:his|her|their|my|the)\\s+(?:\\w+\\s+)?(${RELATIVE})|\\b(?:my|his|her|the)\\s+(${RELATIVE}),?\\s*(?:\\(|aged?|is|who is|\\d)|^\\W*(?:my)\\s+(${RELATIVE})`,
    'gi',
  );
  for (const m of text.matchAll(re)) own.add((m[1] ?? m[2] ?? m[3])!.toLowerCase());
  return own;
}

const STOPS =
  /\b(?:we|I)\s(?=\w)|\b(?:but|however|although|though|whereas|until|which|who)\b|;|:|,\s+(?:he|she|it|they|the|his|her|was|had|then|and\s+(?:he|she|it|was|the))\b|\band\s+(?:he|she|it|they|was|had|has|the|then|on)\b/gi;
/** The part of the sentence that a word before the phrase can still reach. */
function reach(sentence: string, at: number, end: number): { before: string; after: string } {
  let from = 0;
  let to = sentence.length;
  for (const m of sentence.matchAll(STOPS)) {
    if (m.index + m[0].length <= at) from = m.index;
    else if (m.index >= end) {
      to = m.index;
      break;
    }
  }
  return { before: sentence.slice(from, at), after: sentence.slice(end, to) };
}

const DENIED_BEFORE =
  /(?:\b(?:no|not(?! be (?:saved|revived|resuscitated))|never|without|den(?:y|ies|ied)|nor|neither|cannot|rul(?:ed|ing) out|exclud(?:ed|ing)|negative for|free of|absence of|(?:elimination|exclusion) of|alternative (?:causes|diagnoses)|none of|nothing|nobody|instead of|rather than|avoid(?:ed)?)\b|n[’']t\b)(?!\s+(?:only|yet\s+(?:recovered|resolved)))(?:\s+[^\s\d]+){0,9}\s*$/i;
const DENIED_AFTER =
  /^\W*(?:\w+\W+){0,4}?(?:(?:ruled|counted) out|excluded|never came|did not (?:happen|occur|develop)|den(?:ied|ies) (?:both|all|this|it|these|any)|(?:not|never)\s+(?:\w+\s+)?(?:required|needed|necessary|found|seen|present|reported|considered|confirmed|occur\w*|happen\w*)|(?:was|were|is|are)\s+(?:absent|negative|denied|unlikely))/i;
const PAST =
  /\b(?:history of|hx|pmh|past medical|medical history|previous(?:ly)?|years? (?:ago|earlier|before)|decades? ago|since childhood|as a child|in childhood|pre-?existing|long-?standing|known (?:case|to have)|background of|comorbid\w*|before (?:starting|he started|she started|the drug|treatment)|prior to (?:starting|treatment)|last year|back in|chronic|months before|(?:for|since) (?:\w+ ){0,2}(?:\w+ years|(?:his|her|my) (?:teens|twenties|thirties|forties|fifties|childhood))|had an? \w+ in (?:19|20)\d\d)\b/i;
const PLANNED =
  /\b(?:planned|scheduled|booked|elective|pre-?arranged|routine|due (?:to|for)|advised to go|told to go|if\b|should|would|in case|may need|might need|warned|risk of|asked whether|asks? if|worried (?:about|that)|afraid|fear(?:s|ed)?|discuss(?:ed|ing)|consider(?:ed|ing)|suggest(?:ed|ing)|to prevent|prophylaxis|for prevention)\b/i;
const PLANNED_AFTER =
  /^\W*(?:[^.;]{0,40}?\bfor (?:an? |the |his |her )?)?(?:planned|elective|pre-?arranged|pre-?booked|scheduled|routine)\b|^[^.;]{0,70}\b(?:had been|was|were|already) (?:booked|planned|scheduled|arranged)\b/i;
const UNSURE =
  /\b(?:possibl[ey]|perhaps|suspected|may have|might have|probabl[ey]|unclear|thought to|query|\?)/i;

/** Someone in particular: a sentence with one of these is about the case. */
const SOMEONE =
  /\b(?:he|she|his|hers?|him|himself|herself|my|me|I|(?:the|this|our|a|male|female) (?:patient|child|infant|boy|girl|man|woman|lady|gentleman|consumer|caller)|patient[’']s|\d+[- ]?(?:year|month|week|day)s?[- ]old|we (?:present|report|describe|encountered|treated)|(?:is|was) (?:presented|reported|described) here)\b/i;
/** What is known of a drug or a disease, the way an article says it. */
const KNOWLEDGE =
  /\b(?:(?:is|are|remains?) (?:an? |the )?(?:\w+ly )?(?:\w+[- ])?(?:rare|uncommon|common|frequent|infrequent|known|well-\w+|recogni[sz]ed|serious|severe|potential(?:ly)?|life-threatening|condition|disorder|complication|disease|syndrome|used|associated|characteri[sz]ed|defined|treated|indicated|reported)|(?:can|may|could) (?:also |rarely |potentially |sometimes |occasionally |even )*(?:lead|progress|cause|be|result|occur|present|induce|develop|mimic|include|trigger|prevent|manifest|have)|widely|used (?:for|to|in)\b|includes|pathophysiology|(?:often|commonly|rarely|typically|usually|frequently|mainly|generally) \w+|(?:adverse|side|toxic) (?:drug )?(?:effects?|reactions?|events?) (?:of|include|includ\w+|such|profile|are|like|have|reported|associated)|side effect profile|safety concerns?|(?:patients|individuals|people|users|children|adults|women|men|cases) (?:with|who|receiving|taking|treated|undergoing|on|have|should|of|are|were reported)|incidence|prevalence|literature|clinicians?|physicians?|(?:early|timely|prompt) (?:detection|recognition|diagnosis|intervention|identification|discontinuation|management)|awareness|highlights?|underscores?|emphasi[sz]es?|further (?:research|studies)|pandemic|it (?:often )?presents|manifests? as|symptoms (?:include|manifest))\b/i;
/** A sentence of general knowledge says nothing about this patient, however alarming it is. */
export const isGeneral = (sentence: string): boolean => KNOWLEDGE.test(sentence) && !SOMEONE.test(sentence);
/** The same inside a sentence that does speak of the patient: "a rare but potentially fatal complication". */
const GENERAL_BEFORE =
  /\b(?:potentially|(?:can|may|could) (?:be|cause|lead to|result in|become|prove)(?: \w+){0,3}|rare(?:ly)?(?:,)? (?:but|yet|and)(?: \w+){0,2}|(?:side|adverse) (?:effects|reactions|events) (?:include|such as|like)[^.;]*|known to cause[^.;]*|to (?:prevent|avoid)(?: \w+){0,3})\s*$/i;

export interface Narrative {
  text: string;
  sentences: Sentence[];
  /** The first day of the suspect drug, to tell what came before it. */
  startYear: number | undefined;
  ownRelative: Set<string>;
}

export const readNarrative = (c: SafetyCase): Narrative => ({
  text: c.narrative,
  sentences: sentencesOf(c.narrative),
  startYear: c.drugs
    .filter((d) => d.role !== 'concomitant' && d.start)
    .map((d) => Number(d.start!.slice(0, 4)))
    .sort((a, b) => a - b)[0],
  ownRelative: patientIsRelative(c.narrative),
});

export const sentenceAt = (n: Narrative, at: number): Sentence =>
  n.sentences.find((s) => at >= s.start && at < s.end) ?? { start: 0, end: n.text.length, text: n.text };

export function doubtsAt(n: Narrative, span: Span): Doubt[] {
  const s = sentenceAt(n, span.start);
  const { before, after } = reach(s.text, span.start - s.start, Math.min(span.end, s.end) - s.start);
  const around = before + n.text.slice(span.start, span.end) + after;
  const doubts: Doubt[] = [];
  // "Could not be saved" says no in order to say yes.
  const died = /have (?:died|killed|lived|survived|made it|lost)|could not be|did not survive/i.test(
    n.text.slice(span.start, span.end),
  );
  const inside = /\b(?:not|never)\b|n[’']t\b/i.test(n.text.slice(span.start, span.end));
  if ((inside && !died) || (!died && DENIED_BEFORE.test(before)) || DENIED_AFTER.test(after))
    doubts.push('denied');
  const old = [...around.matchAll(/\b(?:19|20)\d\d\b/g)].some(
    (m) => n.startYear !== undefined && Number(m[0]) < n.startYear - 1,
  );
  if (
    old ||
    PAST.test(before) ||
    /^\W*(?:\w+\W+){0,6}?(?:years ago|in childhood|since childhood|as a child|(?:for|since) (?:\w+ ){0,2}(?:\w+ years\b|(?:his|her|my) (?:teens|twenties|thirties|forties|childhood)))/i.test(
      after,
    )
  )
    doubts.push('past');
  const kin = new RegExp(
    `\\b(?:his|her|my|their|patient[’']s|own|a|whose)\\s+(?:\\w+\\s+)?(${RELATIVE})\\b`,
    'i',
  ).exec(s.text.slice(0, Math.max(0, span.start - s.start)));
  if ((kin && !n.ownRelative.has(kin[1]!.toLowerCase())) || /family history/i.test(before))
    doubts.push('relative');
  if (PLANNED.test(before) || PLANNED_AFTER.test(after)) doubts.push('planned');
  if (
    s.text.endsWith('?') &&
    !/^\W*(?:\w+:\s*)?(?:yes|yeah|yep|correct|that.s right)\b/i.test(n.text.slice(s.end))
  )
    doubts.push('asked');
  if (isGeneral(s.text) || GENERAL_BEFORE.test(s.text.slice(0, span.start - s.start))) doubts.push('general');
  if (UNSURE.test(before)) doubts.push('unsure');
  return doubts;
}

/** Every place a pattern is said, with its doubts. */
export function said(n: Narrative, re: RegExp): Array<Said & { match: RegExpMatchArray }> {
  return [...n.text.matchAll(re)].map((m) => {
    const span = { start: m.index, end: m.index + m[0].length };
    return { ...span, doubts: doubtsAt(n, span), match: m };
  });
}

/** The words to quote for a phrase: its sentence, or the part around it when that is long. */
export function quoteAt(n: Narrative, span: Span): string {
  const s = sentenceAt(n, span.start);
  if (s.text.length <= 170) return s.text;
  const cut = [...s.text.matchAll(/[,;:]\s|\s(?=(?:and|but)\s)/g)].map(
    (m) => s.start + m.index + m[0].length,
  );
  const from = cut.filter((x) => x <= span.start - 25).at(-1) ?? s.start;
  const to = cut.find((x) => x >= span.end + 25) ?? s.end;
  return n.text.slice(from, to).replace(/[\s,;:]+$/, '');
}

// ---------------------------------------------------------------- events

export interface EventSaid extends Said {
  id: string;
}
export const eventsSaid = (n: Narrative): EventSaid[] =>
  eventsIn(n.text).map((e) => ({ ...e, doubts: doubtsAt(n, e) }));

// ---------------------------------------------------------------- numbers and dates

const NUMBERS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11,
  twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, eighteen: 18, twenty: 20, 'a couple of': 2,
}; // prettier-ignore
export const NUM =
  '(?:\\d+(?:[.,]\\d+)?|a couple of|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|eighteen|twenty)';
export const toNumber = (s: string): number => {
  const t = s.trim().toLowerCase();
  if (t in NUMBERS) return NUMBERS[t]!;
  // "1,000" is a thousand; "2,5" is two and a half.
  return Number(/^\d{1,3},\d{3}$/.test(t) ? t.replace(',', '') : t.replace(',', '.'));
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
export interface DateSaid extends Said {
  /** Every day it could be: "03/04/2026" is two. */
  days: string[];
  /** "in March", "around the 5th": near enough counts. */
  loose: boolean;
}
const FIRST = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth'];
export const ORDINALS = [
  ...FIRST, 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth',
  'twentieth', ...FIRST.map((x) => `twenty-${x}`), 'thirtieth', 'thirty-first',
]; // prettier-ignore
const iso = (y: number, m: number, d: number): string | null => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
};
export const daysBetween = (a: string, b: string): number => (Date.parse(b) - Date.parse(a)) / 86_400_000;

export function datesSaid(n: Narrative, received: string): DateSaid[] {
  const out: DateSaid[] = [];
  const add = (m: RegExpMatchArray, days: Array<string | null>, loose = false): void => {
    const span = { start: m.index!, end: m.index! + m[0].length };
    const ok = [...new Set(days.filter((d): d is string => d !== null))];
    if (!ok.length || out.some((o) => o.start < span.end && span.start < o.end)) return;
    const near =
      /\b(?:about|around|approximately|approx\.?|circa|some time|early|mid|late|end of|roughly)\s*(?:the\s*)?$/i;
    out.push({
      ...span,
      days: ok,
      doubts: [],
      loose: loose || near.test(n.text.slice(Math.max(0, span.start - 24), span.start)),
    });
  };
  const year = Number(received.slice(0, 4));
  /** No year given: the last such day before the report came in. */
  const recent = (m: number, d: number): string | null => {
    const day = iso(year, m, d);
    return day && day > received ? iso(year - 1, m, d) : day;
  };
  const month = (s: string): number => MONTHS.indexOf(s.slice(0, 3).toLowerCase()) + 1;
  const full = (y: string): number => (y.length === 2 ? 2000 + Number(y) : Number(y));
  const t = n.text;
  for (const m of t.matchAll(/\b(20\d\d)-(\d\d)-(\d\d)\b/g)) add(m, [iso(+m[1]!, +m[2]!, +m[3]!)]);
  for (const m of t.matchAll(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})\b/g))
    add(m, [iso(full(m[3]!), +m[2]!, +m[1]!), iso(full(m[3]!), +m[1]!, +m[2]!)]);
  for (const m of t.matchAll(
    new RegExp(
      `\\b(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?[\\s-]*(${MONTH})\\b\\.?,?[\\s-]*(20\\d\\d|[’']?\\d\\d(?![\\d:.]|\\s*(?:mg|kg|h|${MONTH}\\b)))?`,
      'gi',
    ),
  ))
    add(m, [m[3] ? iso(full(m[3].replace(/\D/g, '')), month(m[2]!), +m[1]!) : recent(month(m[2]!), +m[1]!)]);
  for (const m of t.matchAll(
    new RegExp(
      `\\b(${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\s*(?:mg|kg|%))(?:,?\\s+(20\\d\\d))?`,
      'gi',
    ),
  ))
    add(m, [m[3] ? iso(+m[3], month(m[1]!), +m[2]!) : recent(month(m[1]!), +m[2]!)]);
  for (const m of t.matchAll(new RegExp(`\\b(${ORDINALS.join('|')}) (?:of )?(${MONTH})\\b`, 'gi')))
    add(m, [recent(month(m[2]!), ORDINALS.indexOf(m[1]!.toLowerCase().replace(/\s/, '-')) + 1)]);
  for (const m of t.matchAll(/(?<![\d./])(\d{1,2})[/.](\d{1,2})(?![\d/%]|\.\d|\s*(?:mg|kg|g|ml|mmol|mcg))/g))
    if (
      +m[2]! <= 12 &&
      /\b(?:on|from|since|by|until|the|of|to|admitted|started|stopped|dose|discharged|review)\s*$|\($/i.test(
        t.slice(Math.max(0, m.index - 12), m.index),
      )
    )
      add(m, [recent(+m[2]!, +m[1]!)]);
  // "on the 13th": the month is the one last named.
  for (const m of t.matchAll(/\bthe\s+(\d{1,2})(?:st|nd|rd|th)\b/gi)) {
    const last = out
      .filter((o) => o.end <= m.index)
      .sort((a, b) => a.end - b.end)
      .at(-1);
    if (!last) continue;
    const days = last.days.flatMap((d) => {
      const [y, mo] = [Number(d.slice(0, 4)), Number(d.slice(5, 7))];
      return [iso(y, mo, +m[1]!), mo === 12 ? iso(y + 1, 1, +m[1]!) : iso(y, mo + 1, +m[1]!)];
    });
    add(m, days);
  }
  return out.map((o) => ({ ...o, doubts: doubtsAt(n, o) })).sort((a, b) => a.start - b.start);
}

const IN_DAYS: Record<string, number> = {
  day: 1,
  week: 7,
  fortnight: 14,
  month: 30.4,
  hour: 1 / 24,
  minute: 0,
  year: 365,
};
export interface Wait extends Said {
  days: number;
  /** What it is counted from. */
  from: 'drug' | 'story';
}
/** "ten days after starting", "a week later". */
export function waitsSaid(n: Narrative): Wait[] {
  const unit = '(minute|hour|day|week|fortnight|month)s?';
  const drug = `(?:after|following|into|of|from|post)\\s+(?:\\w+\\s+){0,3}?(?:start|begin|commenc|initiat|introduc|first|treatment|therapy|taking|therap|dos)`;
  const dayN = said(
    n,
    /\bday (\d{1,3}) (?:of|on|after|post)\b(?: (?:the |his |her )?(?:therapy|treatment|drug|starting|tablets?|course|dos\w+))?/gi,
  ).map(({ match, ...s }) => ({ ...s, from: 'drug' as const, days: Number(match[1]) - 1 }));
  const nth = said(
    n,
    new RegExp(
      `\\b(${[...ORDINALS].reverse().join('|')}|\\d{1,2}(?:st|nd|rd|th)) day (?:of|on|after) (?:the |his |her )?(?:therapy|treatment|drug|starting|tablets?|course|dos\\w+)`,
      'gi',
    ),
  ).map(({ match, ...s }) => ({
    ...s,
    from: 'drug' as const,
    days: (ORDINALS.indexOf(match[1]!.toLowerCase()) + 1 || parseInt(match[1]!, 10)) - 1,
  }));
  const been = said(
    n,
    new RegExp(
      `\\bbeen (?:on|taking) (?:\\w+ ){1,2}?(?:for )?(?:nearly |about |almost |some |just )?(${NUM})\\s+${unit}`,
      'gi',
    ),
  ).map(({ match, ...s }) => ({
    ...s,
    from: 'drug' as const,
    days: toNumber(match[1]!) * IN_DAYS[match[2]!.toLowerCase()]!,
  }));
  return [
    ...said(n, new RegExp(`\\b(${NUM})\\s+${unit}\\s+${drug}`, 'gi')).map((s) => ({
      ...s,
      from: 'drug' as const,
    })),
    ...said(n, new RegExp(`\\b(${NUM})\\s+${unit}\\s+(?:later|afterwards|after that|in\\b)`, 'gi')).map(
      (s) => ({ ...s, from: 'story' as const }),
    ),
  ]
    .map(({ match, ...s }) => ({ ...s, days: toNumber(match[1]!) * IN_DAYS[match[2]!.toLowerCase()]! }))
    .concat(dayN, been, nth);
}

// ---------------------------------------------------------------- the patient

const TENS = 'twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety';
const ONES = 'one|two|three|four|five|six|seven|eight|nine';
export interface AgeSaid extends Said {
  years: number;
  /** How far off still counts as the same: "in her seventies", "about". */
  slack: number;
}
export function agesSaid(n: Narrative): AgeSaid[] {
  const per: Record<string, number> = { year: 1, yr: 1, yo: 1, month: 1 / 12, week: 7 / 365, day: 1 / 365 };
  const out: AgeSaid[] = [];
  const take = (re: RegExp, g: number, u: number | null): void => {
    for (const { match, ...s } of said(n, re)) {
      const unit = u === null ? 'year' : (match[u] ?? 'year').toLowerCase().replace(/[\s./-]/g, '');
      const k = per[unit.replace(/s$/, '')] ?? 1;
      const years = Number(match[g]) * k;
      if (years > 115 || out.some((o) => o.start < s.end && s.start < o.end)) continue;
      out.push({ ...s, years, slack: k === 1 ? 0 : Math.max(k * 1.5, years * 0.2) });
    }
  };
  take(/\b(\d{1,3})[\s-]*(year|month|week|day)s?[\s-]*(?:-?old|of age)\b/gi, 1, 2);
  for (const { match, ...s } of said(
    n,
    new RegExp(`\\b(${TENS})(?:[- ](${ONES}))?[\\s-]+years?[\\s-]+old\\b`, 'gi'),
  ))
    out.push({
      ...s,
      years:
        (TENS.split('|').indexOf(match[1]!.toLowerCase()) + 2) * 10 +
        (match[2] ? ONES.split('|').indexOf(match[2].toLowerCase()) + 1 : 0),
      slack: 0,
    });
  take(/\b(\d{1,3})\s*(?:y\/?o|yrs?|year)\b(?!\s*(?:ago|history|later|earlier|of\b))/gi, 1, null);
  take(
    /\b(?:aged?|age:|is|of)\s+(\d{1,3})\b(?!\s\d{3}\b)(?!\s*(?:mg|kg|ml|mcg|%|\/|\.\d|days?|weeks?|months?|hours?|tablets?|units?|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|g\b|mm|cm|st\b|nd\b|rd\b|th\b))/gi,
    1,
    null,
  );
  take(/\b(?:M|F)[\s/]*(\d{1,3})\b(?!\s*(?:kilos?|kgs?|lbs?|stone|cm))/g, 1, null);
  take(/\b(\d{1,3})[\s/]*(?:M|F)\b/g, 1, null);
  take(
    new RegExp(
      `\\b(?:man|woman|lady|gentleman|male|female|boy|girl|patient|caller|${RELATIVE}|mr|mrs|ms)\\b\\s*[,(]\\s*(\\d{1,3})\\b(?!\\s*(?:mg|kg|kilos?|kilograms?|lbs?|pounds|stone|cm|mcg|days?|weeks?|months?|/|\\d|st\\b|\\.\\d))`,
      'gi',
    ),
    1,
    null,
  );
  take(/^\W*(\d{1,3})[\s-]*(?:year|yr|y)?[\s-]*(?:man|woman|male|female|lady)/gi, 1, null);
  return out;
}

export interface SexSaid extends Said {
  sex: Sex;
  /** 1 for "a 54-year-old woman", less for a run of pronouns. */
  sure: number;
}
export function sexSaid(n: Narrative): SexSaid | null {
  const F =
    /\b(?:woman|female|lady|girl|(?:mrs|ms)\.?(?=\s+[a-z]{2})|mother-to-be|pregnant|postmenopausal)\b/gi;
  const M = /\b(?:man|male|gentleman|gent|boy|mr)\b/gi;
  const strong = [
    ...said(n, F).map((s) => ({ ...s, sex: 'female' as const })),
    ...said(n, M).map((s) => ({ ...s, sex: 'male' as const })),
  ].filter((s) => {
    const near = n.text.slice(Math.max(0, s.start - 40), s.end + 30);
    const aged = /\d{1,3}/.test(near) || /patient/i.test(near);
    return !s.doubts.includes('denied') && !s.doubts.includes('relative') && (aged || s.start < 160);
  });
  const kin = [...n.ownRelative].map((r) =>
    /^(?:father|brother|uncle|grandfather|son|husband|dad)$/.test(r)
      ? 'male'
      : /^(?:mother|sister|aunt|grandmother|granny|daughter|wife|mum|mom)$/.test(r)
        ? 'female'
        : null,
  );
  const count = (re: RegExp): RegExpMatchArray[] => [...n.text.matchAll(re)];
  const she = count(/\b(?:she|her|herself)\b/gi);
  const he = count(/\b(?:he|his|him|himself)\b/gi);
  strong.sort((a, b) => a.start - b.start);
  const first = strong[0];
  if (first) {
    const both = strong.some((s) => s.sex !== first.sex);
    return { start: first.start, end: first.end, doubts: [], sex: first.sex, sure: both ? 0.5 : 1 };
  }
  const [many, few, sex] =
    she.length >= he.length ? ([she, he, 'female'] as const) : ([he, she, 'male'] as const);
  if (many.length < 2 || few.length * 3 > many.length || kin.some((k) => k && k !== sex)) return null;
  return {
    start: many[0]!.index!,
    end: many[0]!.index! + many[0]![0].length,
    doubts: [],
    sex,
    sure: few.length ? 0.6 : 0.85,
  };
}

export function weightsSaid(n: Narrative): Array<Said & { kg: number }> {
  return [
    ...said(
      n,
      /\b(\d{1,3}(?:\.\d+)?)\s*(?:kg|kilos?|kilograms?)\b(?!\s*\/)(?!\s*(?:in|over|lighter|heavier|weight (?:loss|gain)))/gi,
    ).map((s) => ({ ...s, kg: Number(s.match[1]) })),
    ...said(n, /\b(\d{4,5})\s*(?:g|grams?)\b/gi).map((s) => ({ ...s, kg: Number(s.match[1]) / 1000 })),
    ...said(n, /\b(\d{2,3})\s*(?:lbs?|pounds)\b/gi).map((s) => ({ ...s, kg: Number(s.match[1]) * 0.4536 })),
    ...said(n, /\b(\d{1,2})(?:\s+st|\s*stone)\b\.?\s*(\d{1,2})?/gi).map((s) => ({
      ...s,
      kg: (Number(s.match[1]) * 14 + Number(s.match[2] ?? 0)) * 0.4536,
    })),
  ].filter(
    (w) =>
      !/(?:lost|gained|put on|mg\/|per|by)\s+(?:\w+\s+)?$/i.test(
        n.text.slice(Math.max(0, w.start - 14), w.start),
      ),
  );
}

// ---------------------------------------------------------------- doses

const MG: Record<string, number> = {
  mg: 1, milligram: 1, g: 1000, gram: 1000, gramme: 1000, gm: 1000, mcg: 0.001, ug: 0.001, µg: 0.001, μg: 0.001,
  microgram: 0.001, microg: 0.001, ng: 0.000001, nanogram: 0.000001,
}; // prettier-ignore
/** One scale for every way of writing a unit: weight in mg, or the unit itself when it is not a weight. */
export function amount(value: number, unit: string): { value: number; scale: string } {
  const u = unit.trim().toLowerCase().replace(/s$/, '');
  // By body size: "mg/m²" and "mg/kg" are scales of their own.
  const by = /^(.+?)\s*\/\s*(kg|m2|m²)(?:\s*\/\s*(?:day|d))?$/.exec(u);
  if (by && by[1]! in MG) return { value: value * MG[by[1]!]!, scale: `mg/${by[2] === 'kg' ? 'kg' : 'm2'}` };
  if (u in MG) return { value: value * MG[u]!, scale: 'mg' };
  if (/^(?:iu|unit|international unit|u|\{?iu\}?)$/.test(u)) return { value, scale: 'unit' };
  return { value, scale: u };
}
const UNIT =
  '(mg|milligrams?|mcg|micrograms?|microg|ug|µg|μg|g|gm|grams?|grammes?|IU|units?|international units?|mL|puffs?|drops?)';

/** Doses a day for a frequency in words. Null when it is not one we know. */
export function timesADay(s: string): number | null {
  const t = ` ${s.toLowerCase().replace(/\s+/g, ' ')} `;
  const every = new RegExp(`every (${NUM}) (hour|day|week|month)s?|(?:q|every )(\\d+) ?h`).exec(t);
  if (every?.[3]) return 24 / Number(every[3]);
  if (every?.[2]) {
    const k = toNumber(every[1]!);
    return every[2] === 'hour' ? 24 / k : 1 / (k * { day: 1, week: 7, month: 30 }[every[2]]!);
  }
  const months = new RegExp(`(?:every |q)(${NUM}|\\d+) ?months?|(\\d+)-?monthly|(half)-?yearly`).exec(t);
  if (months) return 1 / (30 * (months[3] ? 6 : toNumber((months[1] ?? months[2])!)));
  if (/every other day|alternate days?|on alternate|every second day/.test(t)) return 0.5;
  if (
    /once a week|weekly|once per week|a week|per week|each week|every (?:mon|tues|wednes|thurs|fri|satur|sun)day|each (?:mon|tues|wednes|thurs|fri|satur|sun)day|on (?:mon|tues|wednes|thurs|fri|satur|sun)days/.test(
      t,
    )
  ) {
    if (/twice/.test(t)) return 2 / 7;
    if (/three times/.test(t)) return 3 / 7;
    if (/two-?weekly|2-?weekly|fortnight|biweekly/.test(t)) return 1 / 14;
    return 1 / 7;
  }
  if (/fortnight/.test(t)) return 1 / 14;
  if (/monthly|once a month|per month|a month/.test(t)) return /three|3/.test(t) ? 1 / 90 : 1 / 30;
  if (/four times|4 times|\bqds?\b|\bqid\b|q\.d\.s|6-?hourly|six-?hourly/.test(t)) return 4;
  if (/three times|3 times|thrice|\btds\b|\btid\b|t\.d\.s|t\.i\.d|8-?hourly|eight-?hourly/.test(t)) return 3;
  if (
    /twice|two times|2 times|\bbd\b|\bbid\b|b\.d|b\.i\.d|12-?hourly|twelve-?hourly|morning and (?:evening|night)|am and pm/.test(
      t,
    )
  )
    return 2;
  if (
    /once daily|once a day|once-daily|daily|\bod\b|o\.d|\bqd\b|a day|per day|each day|every day|each (?:morning|evening|night)|every (?:morning|evening|night)|nightly|at (?:night|bedtime)|in the (?:morning|evening)|\bqhs\b|\bnocte\b|\bmane\b/.test(
      t,
    )
  )
    return 1;
  return null;
}

const ROUTES: Array<[string, RegExp]> = [
  ['oral', /\b(?:oral(?:ly)?|by mouth|p\.?o\.?|tablets?|capsules?|swallow(?:ed|s)?|per os)\b/i],
  ['intravenous', /\b(?:intravenous(?:ly)?|i\.?v\.?|infusions?|drip|infused)\b/i],
  ['subcutaneous', /\b(?:subcutaneous(?:ly)?|s\.?c\.?|under the skin|subcut)\b/i],
  ['intramuscular', /\b(?:intramuscular(?:ly)?|i\.?m\.?|into (?:the|her|his) (?:muscle|deltoid|buttock))\b/i],
  ['topical', /\b(?:topical(?:ly)?|cream|ointment|gel|applied to|cutaneous|transdermal|patch(?:es)?)\b/i],
  ['inhaled', /\b(?:inhal(?:ed|er|ation|ers)|puffs?|nebuli[sz]ed|respiratory)\b/i],
  ['ophthalmic', /\b(?:eye ?drops?|ophthalmic|into (?:the|each|both|her|his) eyes?)\b/i],
  ['rectal', /\b(?:rectal(?:ly)?|suppositor(?:y|ies)|per rectum)\b/i],
  ['nasal', /\b(?:nasal(?:ly)?|nose spray|intranasal)\b/i],
];
export const routesOf = (s: string): string[] => ROUTES.filter(([, re]) => re.test(s)).map(([r]) => r);
export const routeOf = (s: string): string | null => ROUTES.find(([, re]) => re.test(s))?.[0] ?? null;

export interface DrugSaid extends Said {
  name: string;
}
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Where a listed drug is named. The first word stands for the rest: "metformin hydrochloride" is "metformin". */
export function drugSaid(n: Narrative, name: string): DrugSaid[] {
  const first = name.trim().split(/[\s/,(+-]+/)[0]!;
  const words = first.length > 3 ? [name, first] : [name];
  return said(n, new RegExp(`\\b(?:${words.map(escape).join('|')})\\b`, 'gi')).map((s) => ({
    name,
    start: s.start,
    end: s.end,
    doubts: s.doubts,
  }));
}

export interface DoseSaid extends Said {
  value: number;
  scale: string;
  /** Doses a day, if said beside it. */
  perDay: number | null;
  /** "10 mg/day" is a day's total. */
  total: boolean;
  /** Told as what the dose became, not what it was. */
  changed: boolean;
  /** How many tablets of it, when that is said. */
  count: number;
}
export function dosesSaid(n: Narrative): DoseSaid[] {
  const re = new RegExp(
    `(\\d[\\d,]*(?:\\.\\d+)?)\\s*-?\\s*${UNIT}\\b(\\s*\\/\\s*(?:day|d|24\\s?h)\\b|\\s+(?:per|a|each) day in)?(?!\\s*\\/\\s*(?:d?l|ml|\\d|24))(\\s*\\/\\s*(?:kg|m2|m²|m\\^2)(?!\\w))?`,
    'gi',
  );
  return (
    said(n, re)
      .filter((s) => !/\/\s*$/.test(n.text.slice(0, s.start)))
      // Eight thousand grams is a baby, not a dose.
      .filter((s) => !(/^g/i.test(s.match[2]!) && toNumber(s.match[1]!) > 100))
      .map((s) => {
        const a = amount(toNumber(s.match[1]!), `${s.match[2]!}${(s.match[4] ?? '').replace(/\s|\^/g, '')}`);
        const own = sentenceAt(n, s.start);
        const next = [...n.text.slice(s.end, own.end).matchAll(new RegExp(re.source, 'gi'))][0]?.index;
        const after = n.text.slice(
          s.end,
          Math.min(own.end, s.end + 70, next === undefined ? Infinity : s.end + next),
        );
        const before = n.text.slice(Math.max(own.start, s.start - 34), s.start);
        const many = new RegExp(
          `\\b(${NUM})\\s+(?:x\\s*|times\\s*|little\\s+|of the\\s+|tablets? of\\s+|capsules? of\\s+)?$`,
          'i',
        ).exec(before);
        const count =
          many && /tablet|capsule|pill|\bx\b/i.test(before + after.slice(0, 14)) ? toNumber(many[1]!) : 1;
        return {
        start: s.start, end: s.end, doubts: s.doubts, ...a, count, total: Boolean(s.match[3]),
        perDay: timesADay(after.split(/[.;]|, (?:and|he|she|was)/)[0]!) ?? (/\bweekly\s*$/i.test(before) ? 1 / 7 : null),
        changed: /\b(?:reduc|lower|halv|decreas|cut|drop|down|taper|increas|rais|doubl|up to|titrat|switch|instead|present|now)\w*\b[^.;]*$/i.test(n.text.slice(Math.max(own.start, s.start - 60), s.start)),
      }; // prettier-ignore
      })
  );
}

// ---------------------------------------------------------------- cues

export const CUES = {
  hospital:
    /\b(?:(?:was|were|been|being|got|is|and|patient)\s+(?:\w+\s+)?(?:re-?)?admitted(?!\s+(?:that|she|he|taking|having))|admitted\s+(?:(?:to|via|into|for|on|overnight|through|as|under)\b|\d)|hospitali[sz](?:ed|ation)|(?:emergency|hospital|acute|urgent)\s+admission|admission to|kept (?:in|him in|her in|overnight)(?: hospital| overnight| for)|in-?patient|(?:in|to|into)\s+(?:the\s+)?(?:hospital|intensive care|ICU|ITU|HDU)\b|taken in by ambulance|kept (?:in|on) (?:the |a )?(?:\w+ ){0,3}ward|(?:nights?|days?) (?:in|on) (?:a |the )?(?:\w+ )?(?:ward|unit)|(?:discharged|home|released)\s+(?:from hospital|after\s+\w+\s+(?:days|nights))|hospital stay|intensive care|ICU|(?:kept|lay|spent|stayed|remained|nursed)\b[^.;?]{0,40}\bward|(?:days|nights|week|weeks) (?:in|on) (?:the )?(?:hospital|ward))/gi,
  lifeThreatening:
    /\b(?:life[- ]?threatening|threat(?:ened)? (?:to )?(?:his|her|the patient[’']s)? ?life|nearly died|almost died|(?:could|would|might) (?:easily |well |probably )?have (?:died|killed)|cardiac arrest|cardio-?respiratory arrest|arrested|intubat\w+|mechanical(?:ly)? ventilat\w+|ventilator|resuscitat\w+|CPR|vasopressors?|noradrenaline|norepinephrine|defibrillat\w+|immediate risk of death|fight(?:ing)? for (?:his|her) life|anaphylactic shock|critical condition|critically ill|would have lost (?:him|her)|(?:might|may) not have (?:lived|survived|made it))\b/gi,
  death:
    /(?<!nearly |almost |have |could |might )\b(?:died|passed away|deceased|(?<!cell )death(?![- ](?:rate|protein|receptor|ligand|toll))|dead|demise|succumbed|expired(?!\s+(?:product|batch|pack|tablet))|fatal(?:ly)?|did not survive|could not be (?:saved|revived)|post-?mortem|autopsy)\b/gi,
  disability:
    /\b(?:permanent(?:ly)?\s+(?:\w+\s+)?(?:damag|disab|impair|loss|lost|deaf|blind|weak|unable|visual|hearing|paraly)\w*|disabl\w+|disabilit\w+|wheelchair|(?:unable|cannot|not able) to (?:work|walk|drive|dress|use (?:his|her)|return to work)|(?:can|could) no longer (?:walk|work|drive|dress|care|stand|write|live|look after)|incapacitat\w+|registered blind|regained (?:the |his |her )?ability to (?:walk|speak|move)|(?:loss|damage|disability|impairment|weakness|paralysis)\s+(?:\S+\s+){0,5}?(?:is|was) (?:now )?permanent|(?:depend(?:s|ent|ed)|relies|reliant) on (?:\w+ )?(?:oxygen|a frame|a walker|carers?|a stick|others)|never regained (?!consciousness)|lost the use)\b/gi,
  congenital:
    /\b(?:congenital|birth defects?|malformations?|cleft (?:lip|palate)|born with|spina bifida|neural tube|atrial septal defect|limb reduction)\b/gi,
  otherImportant: /\b(?:medically (?:significant|important)|important medical event)\b/gi,
} as const;

export const OUTCOME_CUES: Array<[Outcome, RegExp]> = [
  [
    'recovered-with-sequelae',
    /\b(?:sequelae?|residual|left with|permanent(?:ly)?|lasting (?:damage|weakness|loss))\b/gi,
  ],
  [
    'not-recovered',
    /\b(?:(?:has|had|have|is|was|were|are|did|does)(?:\s+still)?\s*(?:not|n[’']t|never)\s+(?:yet\s+|been\s+|fully\s+)?(?:recover|resolv|gone|settl|clear|improv|subsid|abat|go away|gone|heal|better)\w*|not (?:yet )?(?:recovered|resolved|gone|improved)|unresolved|ongoing|on-going|persist(?:s|ed|ing|ent)?|continu(?:es|ing) to (?:have|suffer|be|itch|hurt|ache|feel)|not yet (?:to|back|at) (?:\w+ )?(?:baseline|normal)|still \w+ing (?:out|badly|as)|still (?:has|have|had|there|present|suffer\w*|feels?|gets?|having|bleeding|waking|itch\w*|hurts?|ach\w+|sore|puffy|ringing|cough\w*|dizzy|blurry|experienc\w*|with)|no (?:\w+ ){0,2}improvement|no (?:better|relief)|(?:that|it|this|which) has not changed|(?:is|are|was) (?:the )?same as before|remain(?:s|ed) in (?:\w+ )?pain|still (?:not|absent|lodged)|unchanged at|remains? (?:present|symptomatic|unwell|the same)|as bad as)\b/gi,
  ],
  [
    'recovering',
    /\b(?:(?:nearly|almost|mostly|largely) (?:gone|better|cleared|settled|resolved|healed|recovered)|less by|(?:is|are) less\b|partly (?:back|better|gone)|improv(?:ing|ed)|recovering|(?<!no |without |any )(?:(?:gradual|significant|marked|progressive|slow|steady|partial)\s+(?:and \w+ )?improvement)|getting (?:better|easier|less)|resolving|slowly (?:better|getting|healing)|subsiding|easing|on the mend|healing|partially (?:recovered|resolved)|(?:a (?:bit|little)|much|somewhat|slightly) better|settling|fading)\b/gi,
  ],
  [
    'recovered',
    /\b(?:(?:has |had |have |was |were )?(?:fully |completely |now )?(?:recovered|resolved|cleared(?: up)?|subsided|disappeared|settled|abated|(?<!(?:taste|smell|appetite|hearing|sight|voice) )vanished|now none|now nothing|gone(?: away)?|stopped completely|healed)|completely normal|back to (?:normal|usual|baseline|(?:his|her) (?:usual|normal|old) self)|made a (?:full|complete) recovery|(?:complete|full) healing|(?:full|complete) (?:\w+ ){0,2}(?:recovery|resolution|remission)|recovered (?:fully|completely|well)|no longer (?:has|had|have|present|troubled)|returned to (?:normal|baseline)|normali[sz]ed|symptom[- ]free|went away|all (?:gone|clear)|free of symptoms|resolution of|recovery (?:was|on)|without sequelae)\b/gi,
  ],
];

export const ACTION_CUES: Array<[Action, RegExp]> = [
  [
    'withdrawn',
    /\b(?:discontinu\w+|withdrawn|withdrew|stop(?:ped|s)?(?: (?:taking|the|it|using))?|(?:haven[’']t|hasn[’']t|have not|has not) (?:touched|taken|used|had) (?:one|it|any|them|another|a single)|ceased|came off|taken off|no (?:further|more) (?:doses?|tablets?|injections?|infusions?)|halted|terminated|termination of|cessation of|(?:after|following|upon|with|by|of|and) (?:the )?(?:withdrawal|drug withdrawal)(?! (?:symptoms|syndrome|effects|reaction))|abandoned|not (?:be )?re-?started|gave up)\b/gi,
  ],
  [
    'dose-reduced',
    /\b(?:(?:dose|dosage|it|which|drug|medicine)\s+(?:was\s+|has been\s+|had been\s+)?(?:then\s+)?(?:reduced|lowered|halved|decreased|cut|tapered down|dropped|went down)|(?:reduc|lower|halv|decreas)\w+ (?:the |his |her |my )?(?:\w+ )?(?:dose|dosage)|dose reduction|cut (?:down )?to|(?:reduced|lowered|halved|decreased|cut|down|halving|reducing|lowering) (?:the |his |her |my )?(?:\w+ )?(?:from [\d.]+ ?\w+ )?to (?:just |only |the present )?\d|(?:reduc|lower|halv|decreas|cut|brought|stepped|taper|drop)\w*\s+(?:[\w-]+\s+){1,3}(?:back |down )?to (?:the |just |only )?\d|halving it|leaving \d+ ?m?c?g each)\b/gi,
  ],
  [
    'dose-increased',
    /\b(?:dose\s+(?:was\s+|has been\s+)?(?:then\s+)?(?:increased|raised|doubled)|(?:increas|rais|doubl)\w+ (?:the |his |her |my )?(?:\w+ )?dose|(?:stepped|put|went|titrated) up to|increased to \d)\b/gi,
  ],
  [
    'not-changed',
    /(?<!symptoms |pain |fever |rash |decline |bleeding )\b(?:(?:was |were |has |is |has been |been |therapy |treatment )?continu(?:ed|es|ing)(?!\s+to\s+(?:have|suffer|be|deteriorate|worsen|feel|vomit))(?: unchanged| at the same| with| on| as before| the)?|carr(?:y|ies|ied|ying) on|not (?:to )?(?:be )?(?:stop|stopped|discontinued|withdrawn|interrupted)|still (?:taking|on (?:it|the)|takes|using)|unchanged|same dose|no change (?:in|to) (?:the )?(?:dose|drug|treatment|therapy)|remains? on|kept (?:on|the \w+ the same|taking)|maintained)\b/gi,
  ],
];

export const LABS: Array<[string, RegExp]> = [
  ['alt', /\b(?:ALT|SGPT|alanine (?:amino)?transaminase|alanine aminotransferase)\b/gi],
  ['ast', /\b(?:AST|SGOT|aspartate aminotransferase|aspartate transaminase)\b/gi],
  ['alp', /\b(?:ALP|alkaline phosphatase)\b/gi],
  ['bilirubin', /\bbilirubin\b/gi],
  ['creatinine', /\bcreatinine\b(?!\s+(?:kinase|clearance))/gi],
  ['potassium', /\b(?:potassium\b|K\+|K(?=\s*(?:of |was |is |=|:)?\s*\d\.\d))/gi],
  ['sodium', /\b(?:sodium|Na\+)(?!\s+(?:valproate|bicarbonate|chloride))/gi],
  ['calcium', /\bcalcium\b/gi],
  ['magnesium', /\bmagnesium\b/gi],
  ['glucose', /\b(?:glucose|blood sugar|sugar|G?RBS|CBG|BM)\b/gi],
  ['haemoglobin', /\b(?:h(?:a)?emoglobin|Hb|Hgb)\b(?!A1c)/gi],
  ['platelets', /\b(?:platelets?(?: count)?|PLT)\b/gi],
  ['neutrophils', /\b(?:neutrophils?(?: count)?|ANC)\b/gi],
  ['wbc', /\b(?:white (?:blood )?cells?(?: count)?|WBC|leu[ck]ocytes?)\b/gi],
  ['ck', /\b(?:CK|CPK|creatine (?:phospho)?kinase)\b/gi],
  ['inr', /\b(?:INR|international normali[sz]ed ratio)\b/gi],
  ['troponin', /\btroponin(?: [IT])?\b/gi],
  ['lipase', /\blipase\b/gi],
  ['amylase', /\bamylase\b/gi],
  ['crp', /\b(?:CRP|c-reactive protein)\b/gi],
  ['tsh', /\bTSH\b/gi],
  ['egfr', /\beGFR\b/gi],
  ['urea', /\b(?:urea|BUN)\b(?!\/)/gi],
  ['lactate', /\blactate\b/gi],
  ['qtc', /\bQTc?\b(?: interval)?/gi],
  ['ejection fraction', /\b(?:(?:left ventricular )?ejection fraction|LVEF|EF)\b/gi],
  ['temperature', /\b(?:(?:body )?temperature|fever|pyrexia)\b/gi],
  ['ammonia', /\bammonia\b/gi],
  ['albumin', /\balbumin\b/gi],
  ['eosinophils', /\beosinophils?(?: count)?\b/gi],
  ['hba1c', /\bHbA1c\b/gi],
  [
    'level',
    /\b(?:digoxin|lithium|phenytoin|tacrolimus|ciclosporin|theophylline|vancomycin|valproate|carbamazepine) (?:level|concentration)\b|(?:lithium|digoxin|phenytoin) (?=(?:was|of|at|is) \d)|(?<!(?:iron|vitamin|sugar|oxygen|energy) )\blevel\b/gi,
  ],
];
/** The one name for a test, however it is written. */
export const labOf = (name: string): string =>
  /digoxin|lithium|phenytoin|tacrolimus|ciclosporin|theophylline|vancomycin|valpro|carbamazepine/i.test(name)
    ? 'level'
    : (LABS.find(([, re]) => new RegExp(re.source, 'i').test(name))?.[0] ?? name.trim().toLowerCase());

export interface LabSaid extends Said {
  lab: string;
  value: number;
  unit: string;
}
/** A number that is not a date, a dose, a time or a span of days. */
const LAB_VALUE =
  /(?<![\d.,/:-])(\d{1,3} \d{3}|\d[\d,]*(?:\.\d+)?)(?![\d/:]|[.,]\d|-\d|\s?(?:st|nd|rd|th)\b)(?!\s*(?:days?|weeks?|months?|hours?|minutes?|mins?|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|mg\b(?!\/)|mcg\b(?!\/)|times|years?|to\s+\d|tablets?|g\b(?!\s*\/|\s*%))\w*)\s*(x\s*10\^?9\s*\/\s*l|10\^9\/l|%|[µμ]?[a-zA-Zµμ]+\/[a-zA-Zµμ]+|ms(?:ec)?\b)?/gi;
export function labsSaid(n: Narrative): LabSaid[] {
  const out: LabSaid[] = [];
  for (const [lab, re] of LABS)
    for (const s of said(n, re)) {
      const own = sentenceAt(n, s.start);
      const after = n.text.slice(s.end, Math.min(own.end, s.end + 75));
      // "231 before theatre, were 48": every value of the sentence counts, up to the next test that is named.
      const stop =
        LABS.flatMap(([, x]) => new RegExp(x.source, 'i').exec(after)?.index ?? []).sort(
          (a, b) => a - b,
        )[0] ?? after.length;
      let taken = 0;
      for (const m of after.slice(0, stop).matchAll(LAB_VALUE)) {
        const lead = after.slice(0, m.index);
        if (
          /\b(?:normali[sz]\w*|recover\w*|improv\w*|normal|range|reference|ref|limits?|lab|than|day)\b[^,;)]*$|\([^)]*$/i.test(
            lead,
          ) ||
          taken === 2
        )
          continue;
        taken++;
        out.push({
          start: s.start,
          end: s.end + m.index + m[0].trimEnd().length,
          doubts: s.doubts,
          lab,
          value: toNumber(m[1]!.replace(/\s/g, '')),
          unit: m[2] ?? '',
        });
      }
    }
  return out;
}
