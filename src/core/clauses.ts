/**
 * Plans the way people write them. "Set the token lifetime to 24 hours" states
 * no rule, so the claim patterns read nothing in it; it still breaks "tokens
 * expire after 15 minutes".
 *
 * Each sentence is cut into clauses, and a clause becomes a typed frame: a
 * figure somebody sets, a thing somebody picks or bans, an act somebody plans
 * or forbids, a step somebody requires or skips. Two frames clash only by the
 * explicit rules in `clash`, on words that are written on both sides. There is
 * no similarity score and no model here, and what does not fit a frame is left
 * unread, which keeps the plan UNCHECKED.
 *
 * What a sentence merely mentions is not what it proposes: "remove RabbitMQ",
 * "why we rejected Mongo" and "the old limit was 20" plan none of those things.
 */
import { baseUnit } from './conditions';
import { splitSentences } from './normalizer';

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

const FILLER = new Set(
  (
    'a an the this that these those our your their its his her my some any all every each is are was were be been being ' +
    'will would shall should must may can do does did have has had of to for by with and or so then first finally next ' +
    'also just direct directly straight new existing currently now still again only please we i you they it there here ' +
    'too very more in on into onto at from as via'
  ).split(' '),
);
/** One spelling for the forms of a word, so "stored", "stores" and "store" are the same. */
export const stem = (raw: string): string => {
  const w = raw.replace(/\.js$/, '').replace(/['’]s$/, '');
  return w
    .replace(/ies$/, 'y')
    .replace(/(?:ments?|ing|ed|es|s|e)$/, (x) => (w.length - x.length < 3 ? x : ''))
    .replace(/([bdglmnprt])\1$/, '$1')
    .replace(/y$/, 'i');
};
const SAME: Record<string, string> = Object.fromEntries(
  Object.entries({
    production: 'prod',
    prod: 'prod',
    credentials: 'access',
    permissions: 'access',
    rights: 'access',
    signoff: 'approval',
    approve: 'approval',
    okay: 'approval',
    ok: 'approval',
    mongo: 'mongodb',
    postgresql: 'postgres',
    percentage: 'percent',
  }).map(([k, v]) => [stem(k), stem(v)]),
);
const IRREGULAR: Record<string, string> = { sent: 'send', kept: 'keep', written: 'write', built: 'build' };
const word = (w: string): string => {
  const s = stem(IRREGULAR[w] ?? w);
  return SAME[s] ?? s;
};
const rawWords = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/sign[- ]offs?/g, 'signoff')
    // An email address is what "their email" means; "user-facing" is two words.
    .replace(/\bemail\s+address(?:es)?\b/g, 'email')
    .replace(/-facing\b/g, ' facing')
    .match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}_'’]*(?:[.-][\p{L}\p{N}_]+)*/gu) ?? [];
export const tokens = (s: string): Set<string> =>
  new Set(rawWords(s).flatMap((w) => (FILLER.has(w) ? [] : [word(w)])));
const within = (a: ReadonlySet<string>, b: ReadonlySet<string>) => [...a].every((x) => b.has(x));
const equal = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && within(a, b);

// ---------------------------------------------------------------------------
// Figures
// ---------------------------------------------------------------------------

const NUMBER_WORD: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15,
  twenty: 20, thirty: 30, sixty: 60, ninety: 90,
}; // prettier-ignore
const FIGURE = String.raw`(?:[$€£]\s?)?(?:\d[\d,]*(?:\.\d+)?|(?:${Object.keys(NUMBER_WORD).join('|')})\b)\s*(?:%|(?:k|m)\b)?`;
const QUANTITY = String.raw`(?:half\s+an?\s+hour|(?:a|one)\s+quarter\s+of\s+an\s+hour|an?\s+(?:hour|day|week|month|year)|${FIGURE}(?:[ -]?[a-z%]+)?)(?:\s+(?:per|every|each|an?)\s+(?:[a-z]+|\d+\s+[a-z]+))*`;

export interface Figure {
  value: number;
  /** `s`, `byte`, `%`, a currency, or the counted noun. */
  unit: string;
  /** "per minute per key", as words. */
  per: string;
  /** Written in months or years, which have no exact length: "1 year" and "365 days" are not a conflict. */
  calendar: boolean;
  /** As written, for the reader. */
  raw: string;
}
export function readFigure(raw: string): Figure | null {
  let s = raw
    .toLowerCase()
    .replace(/half\s+an?\s+hour/, '30 minutes')
    .replace(/(?:a|one)\s+quarter\s+of\s+an\s+hour/, '15 minutes')
    .replace(/^an?\s+(hour|day|week|month|year)/, '1 $1')
    .replace(/(\d),(?=\d{3}\b)/g, '$1');
  s = s.replace(/^([a-z]+)\b/, (w) => (w in NUMBER_WORD ? String(NUMBER_WORD[w]) : w));
  const m = s.match(
    /^([$€£])?\s?(\d+(?:\.\d+)?)\s*(k(?![a-z])|m(?![a-z]))?\s*-?([a-z]+|%)?((?:\s+(?:per|every|each|an?)\s+(?:[a-z]+|\d+\s+[a-z]+))*)/,
  );
  if (!m) return null;
  let value = Number(m[2]) * (m[3] === 'k' ? 1e3 : m[3] === 'm' ? 1e6 : 1);
  let unit = m[4] ?? '';
  if (m[1]) unit = { $: 'usd', '€': 'eur', '£': 'gbp' }[m[1]]!;
  else if (unit) {
    const base = baseUnit(unit);
    if (base) [value, unit] = [value * base.factor, base.unit];
    else unit = /^(?:usd|dollars?)$/.test(unit) ? 'usd' : /^euros?$/.test(unit) ? 'eur' : stem(unit);
  }
  const per = (m[5] ?? '').trim().split(/\s+(?=per|every|each|an?\s)/).map((p) => p.replace(/^(?:per|every|each|an?)\s+/, '').split(' ').map(stem).join(' ')).filter(Boolean).sort().join(','); // prettier-ignore
  return { value, unit, per, calendar: /^(?:months?|years?)$/.test(m[4] ?? ''), raw: raw.trim() };
}

// ---------------------------------------------------------------------------
// Frames
// ---------------------------------------------------------------------------

type Verb =
  | 'use' | 'remove' | 'store' | 'log' | 'deploy' | 'change' | 'copy' | 'call' | 'give' | 'send' | 'merge' | 'other'; // prettier-ignore
const VERBS: Record<Exclude<Verb, 'other'>, string> = {
  use: 'use add install introduce adopt create build scaffold spin choose pick standardise standardize',
  remove: 'remove delete drop uninstall retire purge',
  store: 'store save persist put keep write',
  log: 'log print',
  deploy: 'deploy release ship launch roll push publish',
  change: 'rename change modify edit alter',
  copy: 'copy clone duplicate',
  call: 'call invoke',
  give: 'give grant',
  send: 'send email post',
  merge: 'merge',
};
const VERB_OF = new Map(
  Object.entries(VERBS).flatMap(([k, list]) => list.split(' ').map((w) => [stem(w), k as Verb] as const)),
);
/** Verbs that open an instruction but fit no class above. They matter for where a clause begins. */
const OTHER_VERBS = new Set(
  (
    'set raise increase lower reduce extend bump cap limit let allow accept run configure update wrap leave skip bypass ' +
    'replace switch move migrate read return validate hash schedule show document open fix refactor test tag ask request ' +
    'assign transfer hand wire expire implement point make get explain wait check go introduce tell backfill take'
  ).split(' '),
);

export interface When {
  weekday?: string;
  /** `MM-DD`, or a range of them. */
  day?: string;
  until?: string;
}
type Words = ReadonlySet<string>;
export type Frame = { sentence: string; start: number; whole: boolean } & (
  | { kind: 'figure'; of: Words; figure: Figure; shape: 'cap' | 'expiry' | 'kept' | 'set' }
  | { kind: 'use'; thing: Words; scope: Words; onlyNew: boolean }
  | { kind: 'avoid'; thing: Words; scope: Words; onlyNew: boolean; except: boolean }
  | { kind: 'never'; verb: Verb; object: Words; place: Words; outside: boolean; prod: boolean; when: When | null; except: boolean }
  | { kind: 'do'; verb: Verb; object: Words; all: Words; outside: boolean; prod: boolean; when: When | null; without: Words[]; sure: boolean }
  | { kind: 'may'; verb: Verb; object: Words; place: Words; outside: boolean; prod: boolean; when: When | null }
  | { kind: 'needs'; verb: Verb | null; event: Words; prod: boolean; step: Words; except: boolean }
  | { kind: 'owner'; of: Words; who: string }
  | { kind: 'case'; noun: string; style: Style }
  | { kind: 'named'; noun: string; name: string }
); // prettier-ignore
type Of<K extends Frame['kind']> = Extract<Frame, { kind: K }>;
type Bare = Frame extends infer F
  ? F extends Frame
    ? Omit<F, 'sentence' | 'start' | 'whole'>
    : never
  : never;

type Style = 'snake_case' | 'camelCase' | 'PascalCase' | 'kebab-case';
const STYLES: Record<Style, RegExp> = {
  snake_case: /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/,
  camelCase: /^[a-z][a-z0-9]*(?:[A-Z][a-z0-9]*)*$/,
  PascalCase: /^[A-Z][A-Za-z0-9]*$/,
  'kebab-case': /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/,
};

const WEEKDAY = /\b(mon|tues|wednes|thurs|fri|satur|sun)days?\b/i;
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const DAY = String.raw`(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?|(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)\b`;
const dayOf = (m: RegExpMatchArray | null, at = 1): string | undefined => {
  if (!m) return undefined;
  const month = (m[at] ?? m[at + 3])?.toLowerCase();
  const day = m[at + 1] ?? m[at + 2];
  return month && day
    ? `${String(MONTHS.indexOf(month) + 1).padStart(2, '0')}-${day.padStart(2, '0')}`
    : undefined;
};
function whenOf(s: string): When | null {
  const range = s.match(new RegExp(String.raw`\bfrom\s+${DAY}\s+(?:until|to|through|till)\s+${DAY}`, 'i'));
  if (range) return { day: dayOf(range)!, until: dayOf(range, 5)! };
  const weekday = s.match(WEEKDAY)?.[1]?.toLowerCase();
  const day = dayOf(s.match(new RegExp(String.raw`\bon\s+${DAY}`, 'i')));
  return weekday || day ? { ...(weekday ? { weekday } : {}), ...(day ? { day } : {}) } : null;
}
const inRange = (day: string, r: When): boolean =>
  r.until! >= r.day! ? day >= r.day! && day < r.until! : day >= r.day! || day < r.until!;
/** Whether the act falls when the rule applies. Unknown when the plan names no day. */
function sameTime(rule: When | null, act: When | null): boolean {
  if (!rule) return true;
  if (!act) return false;
  if (rule.until) return !!act.day && inRange(act.day, rule);
  return (rule.weekday ?? null) === (act.weekday ?? null) && (!rule.day || rule.day === act.day);
}

const PROD = /\bprod(?:uction)?\b/i;
const NOT_PROD = /\b(?:staging|development|dev|qa|uat|sandbox|test\s+env\w*)\b/i;
const EXCEPT = /\b(?:except(?:\s+for)?|unless|other\s+than|apart\s+from)\b/i;
const NO_EXCEPTIONS = /\bno\s+exceptions?\b/i;
const excepted = (s: string) => EXCEPT.test(s) && !NO_EXCEPTIONS.test(s);
const PREPOSITION =
  /\s+(?=(?:in|into|to|on|onto|outside|inside|within|from|via|through|with|at|for|before|after|during|while|so|because|since|when|if|unless|except)\b)/i;
/** The first noun phrase, and what follows it. */
const cut = (s: string): [string, string] => {
  const at = s.search(PREPOSITION);
  return at < 0 ? [s, ''] : [s.slice(0, at), s.slice(at + 1)];
};
const placeOf = (rest: string): Words => {
  const m = rest.match(/^(?:in|into|to|on|onto|outside|inside|within|from|via|through|at)\s+(.+)$/i);
  if (!m || WEEKDAY.test(m[1]!)) return new Set();
  return tokens(cut(m[1]!.replace(/[,;.].*$/, ''))[0]);
};
const onlyNew = (s: string) => /\bnew\b/i.test(s);

/** The class of an act, once "write … to the logs" is seen for what it is. */
const actOf = (verb: string, rest: string): Verb => {
  const said = verb.toLowerCase();
  const v = VERB_OF.get(stem(IRREGULAR[said] ?? said)) ?? 'other';
  if (v === 'store' && /\b(?:to|in|into)\s+(?:the\s+)?(?:[\w-]+\s+){0,2}logs?\b/i.test(rest)) return 'log';
  // "Push the image to the registry" and "push a branch" put nothing in front of users.
  if (/^push/i.test(verb) && !PROD.test(rest)) return 'other';
  return v;
};
const LOG_WORDS = new Set(['log'].map(word));
const minus = (a: Words, b: Words): Words => new Set([...a].filter((x) => !b.has(x)));

// ---------------------------------------------------------------------------
// Rules: what a sentence says holds
// ---------------------------------------------------------------------------

const MEASURE =
  /\b(?:maximum|max|limit|cap|lifetime|ttl|expiry|expiration|duration|retention(?:\s+(?:period|window))?|window|period|timeout)\b/gi;
const measured = (s: string): Words => {
  const t = tokens(s.replace(MEASURE, ' '));
  return t;
};
const figureFrame = (of: string, raw: string, shape: Of<'figure'>['shape']): Bare | null => {
  const figure = readFigure(raw.trim());
  const subject = measured(of);
  return figure && subject.size ? { kind: 'figure', of: subject, figure, shape } : null;
};

const BANNED = String.raw`(?:is|are)\s+(?:banned|prohibited|forbidden|not\s+(?:an\s+option|allowed|permitted|to\s+be\s+(?:used|introduced|added)))(?:\s+again)?`;

function ruleFrames(s: string): Bare[] {
  const out: Bare[] = [];
  const add = (f: Bare | null) => {
    if (f) out.push(f);
  };
  const except = excepted(s);
  let m: RegExpMatchArray | null;

  // Figures.
  if ((m = s.match(new RegExp(String.raw`^(.+?)\s+(?:is|are|must\s+be)\s+(?:capped|limited|restricted)\s+(?:at|to)\s+(${QUANTITY})`, 'i')))) add(figureFrame(m[1]!, m[2]!, 'cap')); // prettier-ignore
  else if ((m = s.match(new RegExp(String.raw`^(.+?)\s+(?:expires?|times?\s+out|lasts?)\s+(?:after\s+|for\s+)?(${QUANTITY})`, 'i')))) add(figureFrame(m[1]!, m[2]!, 'expiry')); // prettier-ignore
  else if ((m = s.match(new RegExp(String.raw`^(.+?)\s+(?:is|are)\s+(?:kept|retained|stored)\s+for\s+(${QUANTITY})`, 'i')))) add(figureFrame(m[1]!, m[2]!, 'kept')); // prettier-ignore
  else if ((m = s.match(new RegExp(String.raw`^(?:the\s+)?((?:[\w-]+\s+)*?(?:limit|cap|timeout|lifetime|ttl|retention\s+period|maximum)(?:\s+(?:for|of)\s+[^,;]+?)?)\s+(?:is|=)\s+(${QUANTITY})`, 'i')))) add(figureFrame(m[1]!, m[2]!, 'set')); // prettier-ignore

  // "Use A for S, not B", "A, not B".
  const scopeIn = (x: string) => tokens(x.match(/\b(?:for|in)\s+(?!favou?r)([^,;.]+)/i)?.[1] ?? '');
  if (
    (m = s.match(
      /^(?:(?:always|please)\s+)?(?:we\s+)?(?:use|run\s+(?:the\s+\w+\s+)?on|standardi[sz]e\s+on)\s+(?:the\s+(?:shared\s+)?)?([^,;]+?)(?:\s+((?:for|in)\s+[^,;]+?))?(?:,?\s+(?:not|never|instead\s+of|rather\s+than)\s+([^,;]+?))?(?:,?\s+((?:for|in)\s+[^,;]+))?$/i,
    ))
  ) {
    // prettier-ignore
    const scope = scopeIn(m[2] ?? m[4] ?? '');
    const thing = tokens(m[1]!);
    if (thing.size && thing.size <= 3)
      add({ kind: 'use', thing, scope, onlyNew: onlyNew(m[2] ?? m[4] ?? '') });
    if (m[3]) {
      const not = tokens(cut(m[3])[0]);
      if (not.size && not.size <= 3) add({ kind: 'avoid', thing: not, scope, onlyNew: onlyNew(m[2] ?? m[4] ?? ''), except }); // prettier-ignore
    }
  } else if (
    (m = s.match(
      /^(.+?)\s+(?:runs?|stores?\s+[\w ]+?|lives?)\s+(?:on|in)\s+([^,;]+?)(?:\s+(?:images?|clusters?))?(?:,\s+not\s+([^,;]+))?$/i,
    ))
  ) {
    const kind = tokens(s.match(/\b(images?|clusters?)\b/i)?.[1] ?? '');
    const scope = tokens(m[1]!);
    add({ kind: 'use', thing: tokens(m[2]!), scope: new Set([...scope, ...kind]), onlyNew: onlyNew(m[1]!) });
    if (m[3]) add({ kind: 'avoid', thing: tokens(m[3]), scope: kind, onlyNew: onlyNew(m[1]!), except });
  }
  // "X is banned (in S)", "X is not an option for S".
  if ((m = s.match(new RegExp(String.raw`^([\w@./-]+(?:\s+[\w@./-]+)?)\s+${BANNED}\b(.*)$`, 'i')))) {
    const scope = /\bto\s+(?!be)/i.test(m[2]!)
      ? null
      : tokens(m[2]!.replace(/^\s*(?:for|in)\b|[;,].*$/gi, ' '));
    if (scope) add({ kind: 'avoid', thing: tokens(m[1]!), scope, onlyNew: onlyNew(m[2]!), except });
  }

  // Forbidden acts.
  const never = (verb: string, object: string, rest: string, all = `${object} ${rest}`): Bare | null => {
    const v = actOf(verb, ` ${rest}`);
    const things = tokens(object.replace(/\bor\b.*$/i, ' '));
    if (v === 'other' || (!things.size && v !== 'deploy')) return null;
    return {
      kind: 'never', verb: v, object: v === 'log' ? minus(things, LOG_WORDS) : things, place: v === 'log' ? new Set() : placeOf(rest),
      outside: /\boutside\b/i.test(rest), prod: PROD.test(all), when: whenOf(all), except,
    }; // prettier-ignore
  };
  if ((m = s.match(/^(?:we\s+)?(?:never|do\s+not|don['’]t)\s+([a-z]+)\s+(.+)$/i))) {
    const [object, rest] = cut(/^to\s/i.test(m[2]!) ? ` ${m[2]!}` : m[2]!);
    add(never(m[1]!, object, rest));
  } else if (
    (m = s.match(
      /^(.+?)\s+(?:(?:must|may|can|should|shall)\s*(?:not|never)\s+(?:ever\s+)?be|(?:is|are)\s+never(?:\s+to\s+be)?)\s+([a-z]+)\s*(.*)$/i,
    ))
  ) {
    // "Not before June" and "not on weekends" forbid a time, which only a plan that names one can break.
    if (!/^(?:before|after|until|during|while)\b/i.test(m[3]!)) add(never(m[2]!, m[1]!, m[3]!));
  } else if ((m = s.match(/^no\s+(.+?)$/i))) {
    const [object, rest] = cut(m[1]!);
    const last = object.trim().split(/\s+/).at(-1)!;
    const verb = last.replace(/(?:ments?|s)$/i, '');
    if (VERB_OF.get(stem(verb)) === 'deploy') add(never(verb, minusLast(object, true), rest, m[1]!));
    else if (tokens(object).size <= 4)
      add({ kind: 'avoid', thing: usable(object), scope: placeOf(rest), onlyNew: onlyNew(object), except });
  } else if ((m = s.match(/^nobody\s+(?:gets|has|is\s+given)\s+(.+)$/i))) {
    const [object, rest] = [m[1]!, ''];
    add({ ...(never('give', object, rest) as Of<'never'>) });
  } else if ((m = s.match(/^(.+?)\s+(?:is|are)\s+frozen\b(.*)$/i))) {
    const last = m[1]!.trim().split(/\s+/).at(-1)!;
    const when = whenOf(m[2]!);
    if (/^(?:deploy(?:ment)?s?|releases?)$/i.test(last))
      add({ ...(never('deploy', minusLast(m[1]!, true), '', m[1]!) as Of<'never'>), when });
    else add(never('change', m[1]!, ''));
  }
  // Inside one sentence: "…; no bare fetch calls."
  if ((m = s.match(/[;,]\s+no\s+([^;,]+)$/i))) {
    const [object, rest] = cut(m[1]!);
    if (usable(object).size === 1) add({ kind: 'avoid', thing: usable(object), scope: placeOf(rest), onlyNew: false, except }); // prettier-ignore
  }
  // What is allowed.
  if ((m = s.match(/^(.+?)\s+(?:is|are)\s+(?:allowed|permitted)\s+to\s+be\s+([a-z]+)\s*(.*)$/i))) {
    const v = actOf(m[2]!, ` ${m[3]!}`);
    if (v !== 'other') add({ kind: 'may', verb: v, object: v === 'log' ? minus(tokens(m[1]!), LOG_WORDS) : tokens(m[1]!), place: v === 'log' ? new Set() : placeOf(m[3]!), outside: /\boutside\b/i.test(m[3]!), prod: PROD.test(s), when: whenOf(s) }); // prettier-ignore
  }
  // "Production releases are (not) allowed on Sundays."
  if (
    (m = s.match(
      /^(.*?\b(?:deploy(?:ment)?s?|releases?))\s+(?:is|are)\s+(not\s+)?(?:allowed|permitted)\b(?!\s+to\b)(.*)$/i,
    ))
  ) {
    const object = tokens(minusLast(m[1]!, true));
    const same = { verb: 'deploy' as const, object, place: new Set<string>(), outside: false, prod: PROD.test(s), when: whenOf(s) }; // prettier-ignore
    add(m[2] ? { kind: 'never', ...same, except } : { kind: 'may', ...same });
  }

  // Required steps.
  const needs = (event: string, step: string) => {
    const last = event.trim().split(/\s+/).at(-1) ?? '';
    const verb = VERB_OF.get(stem(last.toLowerCase().replace(/(?:ments?|s)$/, ''))) ?? null;
    add({
      kind: 'needs', verb: verb === 'deploy' ? verb : null, prod: PROD.test(event), except,
      event: minus(tokens(verb === 'deploy' ? minusLast(event, true) : event), tokens('change facing production')),
      step: tokens(step),
    }); // prettier-ignore
  };
  if (
    (m = s.match(
      /^(.+?)\s+(?:needs?|requires?|must\s+have|need\s+to\s+have)\s+(?:an?\s+)?(?:[\w-]+\s+)?(?:approvals?|sign-?\s?offs?)\b/i,
    ))
  )
    needs(m[1]!, 'approval'); // prettier-ignore
  else if ((m = s.match(/^(.+?)\s+ships?\s+behind\s+(?:an?\s+)?([\w -]+)/i))) {
    out.push({ kind: 'needs', verb: 'deploy', prod: false, except, event: minus(tokens(m[1]!), tokens('change facing')), step: new Set([[...tokens(m[2]!)].at(-1)!]) }); // prettier-ignore
  } else if ((m = s.match(/^(.+?)\s+must\s+(?:go|run|pass)\s+through\s+([^,;]+)/i))) needs(m[1]!, m[2]!);

  if ((m = s.match(/^(?:changes\s+to\s+)?(.+?)\s+(?:go|goes)\s+through\s+(@[\w.-]+),\s+who\s+owns\b/i))) add({ kind: 'owner', of: tokens(m[1]!), who: m[2]!.toLowerCase() }); // prettier-ignore
  else if ((m = s.match(/^(.+?)\s+(?:is|are)\s+owned\s+by\s+(@[\w.-]+)/i))) add({ kind: 'owner', of: tokens(m[1]!), who: m[2]!.toLowerCase() }); // prettier-ignore

  if ((m = s.match(/^(?:[\w-]+\s+)?([a-z]+)s\s+(?:is|are|use|must\s+be)\s+(snake_case|camelCase|PascalCase|kebab-case)$/i)))
    add({ kind: 'case', noun: stem(m[1]!.toLowerCase()), style: Object.keys(STYLES).find((k) => k.toLowerCase() === m![2]!.toLowerCase()) as Style }); // prettier-ignore
  return out;
}
const minusLast = (s: string, dropEnvironment = false): string =>
  s
    .trim()
    .split(/\s+/)
    .slice(0, -1)
    .filter((w) => !dropEnvironment || !PROD.test(w))
    .join(' ');
/** "bare fetch calls" bans fetch. */
const usable = (s: string): Words =>
  tokens(s.replace(/\b(?:bare|raw|direct|plain|calls?|usage|uses?)\b/gi, ' '));

// ---------------------------------------------------------------------------
// Plans: what a sentence proposes to do
// ---------------------------------------------------------------------------

/** Not a proposal: how things were, what was turned down, or a condition on something else. */
const NOT_PROPOSED =
  /^(?:the\s+)?(?:old|previous|former|earlier|outdated)\b|^(?:previously|formerly|until\s+now|before\s+this)\b|\bused\s+to\b|^we\s+(?:rejected|considered|decided\s+against|previously)\b|^(?:why|because|since)\b/i;
export const isHistory = (sentence: string): boolean => NOT_PROPOSED.test(sentence.replace(/^[\s>*+-]+/, ''));

const LEAD =
  /^(?:(?:[-*+]|\d+[.)])\s+)?(?:\[[ x]\]\s+)?(?:(?:plan|first|then|next|finally|also|now|after\s+that)\b[:,]?\s+)*(?:(?:i['’]ll|i\s+will|we['’]ll|we\s+will|let['’]s|please|i['’]m\s+going\s+to|we\s+(?:should|need\s+to|can)|i\s+need\s+to|just)\s+)*/i;
const verbAt = (w: string) =>
  OTHER_VERBS.has(w.toLowerCase()) ||
  Object.values(VERBS).some((l) => l.split(' ').includes(w.toLowerCase()));
/** Clauses of one sentence, each beginning with its own verb. */
export function clausesOf(sentence: string): string[] {
  const parts = sentence.split(/\s*;\s*/).flatMap((p) => {
    const out: string[] = [];
    let from = 0;
    for (const m of p.matchAll(
      /(?:,\s+(?:and\s+|then\s+|and\s+then\s+)?|\s+(?:and\s+then|and|then)\s+)(?=([a-z]+)\b)/gi,
    )) {
      if (!verbAt(m[1]!)) continue;
      out.push(p.slice(from, m.index));
      from = m.index + m[0].length;
    }
    return [...out, p.slice(from)];
  });
  return parts.map((p) => p.trim()).filter(Boolean);
}

const WITHOUT = /\b(?:without|bypass(?:ing)?|skip(?:ping)?|no\s+need\s+for)\s+([^,;.]+)/gi;
/** Words after which a thing is what is being left, not what is being taken up. */
const LEAVING =
  /\b(?:instead\s+of|rather\s+than|not|never|no\s+longer|away\s+from|from|out\s+of|why|without|about|against)\b/i;

/** What follows is left out of the act. */
const NOT_DONE = /[,\s]+(?:but\s+)?(?:never|not|without|except|excluding|instead\s+of|rather\s+than)\b/i;
/** A masked or hashed value is no longer the value a rule speaks of. */
const ALTERED =
  /\b(?:hash\w*|mask\w*|redact\w*|anonymi[sz]\w*|pseudonymi[sz]\w*|encrypt\w*|tokeni[sz]\w*|obfuscat\w*|scrub\w*|strip\w*)\b/i;
/** "The card number is saved on the order": it may describe today or the plan, so it only ever raises a question. */
const PASSIVE =
  /^(.+?)\s+(?:is|are|gets?|will\s+be)\s+(stored|saved|kept|written|logged|printed|deployed|released|copied|cloned|sent|emailed|persisted)\b(?!\s+by\b)\s*(.*)$/i;

function planFrames(s: string): Bare[] {
  const out: Bare[] = [];
  let m: RegExpMatchArray | null;
  const add = (f: Bare | null) => {
    if (f) out.push(f);
  };
  let day: When | null = null;
  for (const clause of clausesOf(s)) {
    const text = clause.replace(LEAD, '').replace(/[.!]+$/, '');
    const [verb = '', ...rest] = text.split(/\s+/);
    const passive = text.match(PASSIVE);
    if (passive && !/\b(?:no|not|never)\b/i.test(clause)) {
      const all = tokens(clause);
      add({ kind: 'do', verb: actOf(passive[2]!, ` ${passive[3]!}`), object: tokens(passive[1]!), all, outside: /\boutside\b/i.test(clause), prod: !NOT_PROD.test(clause) && PROD.test(clause), when: whenOf(clause), without: [], sure: false }); // prettier-ignore
      continue;
    }
    if (!verbAt(verb) || /^(?:not|never)$/i.test(verb)) continue;
    const tail = rest.join(' ');
    const own = whenOf(clause);
    const when: When | null =
      own ?? (/\b(?:right\s+after|immediately|straight\s+away|at\s+once)\b/i.test(clause) ? day : null);
    day = own ?? day;
    const without = [...clause.matchAll(WITHOUT)].map((x) => tokens(x[1]!));
    if (/^(?:skip|bypass)$/i.test(verb)) without.push(tokens(cut(tail)[0]));

    // Figures.
    if ((m = text.match(new RegExp(String.raw`^(?:set|raise|increase|lower|reduce|extend|bump|change|cap|limit|configure)\s+(?:the\s+)?(.+?)\s+(?:to|at)\s+(${QUANTITY})`, 'i')))) add(figureFrame(m[1]!, m[2]!, /^(?:cap|limit)/i.test(verb) ? 'cap' : 'set')); // prettier-ignore
    if ((m = text.match(new RegExp(String.raw`\bexpire\s+(?:the\s+)?(.+?)\s+after\s+(${QUANTITY})`, 'i')))) add(figureFrame(m[1]!, m[2]!, 'expiry')); // prettier-ignore
    if ((m = text.match(new RegExp(String.raw`\b(?:delete|purge|remove)\s+(?:the\s+)?(.+?)\s+after\s+(${QUANTITY})`, 'i')))) add(figureFrame(m[1]!, m[2]!, 'kept')); // prettier-ignore
    if ((m = text.match(/^(?:assign|transfer|give|hand)\s+(?:the\s+)?(.+?)\s+(?:over\s+)?to\s+(@[\w.-]+)\s+as\s+(?:the\s+|its\s+)?(?:new\s+)?owner\b/i))) add({ kind: 'owner', of: tokens(m[1]!), who: m[2]!.toLowerCase() }); // prettier-ignore
    if ((m = text.match(new RegExp(String.raw`\b(?:accept|allow|give|offer)\s+(?:the\s+)?(.+?)\s+(?:of\s+)?up\s+to\s+(${QUANTITY})`, 'i')))) add(figureFrame(m[1]!, m[2]!, 'cap')); // prettier-ignore

    // Picking one thing over another.
    if (/^(?:replace|switch|move|migrate)$/i.test(verb)) {
      m = tail.match(/^(.*?)\s+(?:with|to|onto)\s+(.+)$/i);
      if (m) add({ kind: 'do', verb: 'use', object: tokens(m[2]!), all: tokens(clause), outside: false, prod: false, when, without, sure: true }); // prettier-ignore
      continue;
    }
    const v = actOf(verb, ` ${tail}`);
    const taken =
      v === 'use' ? tail.slice(0, tail.search(LEAVING) < 0 ? undefined : tail.search(LEAVING)) : tail;
    const place = NOT_PROD.test(clause) ? false : PROD.test(clause);
    // "Log the request ID, never the key" plans nothing about the key.
    const done = clause.split(NOT_DONE)[0]!;
    add({
      kind: 'do', verb: v, all: tokens(done), outside: /\boutside\b/i.test(done), prod: place, when, without, sure: !ALTERED.test(clause),
      object: v === 'use' ? tokens(taken) : v === 'log' || v === 'store' || v === 'give' ? tokens(tail.split(NOT_DONE)[0]!) : tokens(cut(tail)[0]),
    }); // prettier-ignore
  }
  if ((m = s.match(/(@[\w.-]+)\b(.*?)\b(?:since|because|as)\s+(?:he|she|they)\s+owns?\s+(?:it|(.+?))[.!]?$/i)))
    add({ kind: 'owner', of: tokens((m[3] ?? m[2]!).replace(/\b(?:sign\s+off|review|approve|changes?)\b/gi, ' ')), who: m[1]!.toLowerCase() }); // prettier-ignore
  if ((m = s.match(/`([\w-]+)`\s+([a-z]+)\b/))) add({ kind: 'named', noun: stem(m[2]!), name: m[1]! });
  return out;
}

/** A line of code that calls something: what it calls. */
function codeFrames(line: string): Bare[] {
  if (/^\s*(?:-|\/\/|#|\*)/.test(line)) return [];
  return [...line.matchAll(/(?<![\w.])([a-zA-Z_$][\w$]*)\(/g)].map((m) => ({
    kind: 'do', verb: 'use', object: tokens(m[1]!), all: tokens(line), outside: false, prod: false, when: null, without: [], sure: true,
  })); // prettier-ignore
}

const GRANT = /[;,]\s*(?:exception|waiver)\s+(?:approved|granted|signed\s+off)\s+by\s.*$/i;
/** Every frame in a text, with the sentence it came from and where that starts, in UTF-16 units. */
export function readFrames(text: string, as: 'rule' | 'plan'): Frame[] {
  const out: Frame[] = [];
  let from = 0;
  let code = false;
  for (const sentence of splitSentences(text)) {
    const start = text.indexOf(sentence, from);
    from = start + sentence.length;
    const fence = /^```/.test(sentence);
    if (fence) {
      const opened = !code;
      code = /^```\s*\w*$/.test(sentence) ? !code : code;
      if (opened) continue;
    }
    if (sentence.endsWith('?')) continue;
    if (code || fence) {
      if (as === 'plan')
        out.push(...codeFrames(sentence).map((f) => ({ ...f, sentence, start, whole: false }) as Frame));
      continue;
    }
    if (as === 'plan' && isHistory(sentence)) continue;
    const bare = sentence
      .replace(/[`*]/g, (c) => (as === 'plan' && c === '`' ? c : ''))
      .replace(/^(?:[A-Z][\w-]*\d+|ADR-\d+)\s*:\s*/, '')
      .replace(/^\s*(?:[-+]|\d+[.)])\s+/, '')
      .replace(/[.!]+$/, '')
      .trim();
    const parts = as === 'rule' ? bare.split(/\s*;\s*|(?<=\w)\.\s+/) : [bare];
    const rules = [...new Set([bare, ...parts])].flatMap(ruleFrames);
    const plans = as === 'plan' ? planFrames(bare) : [];
    // The clause that grants an exception is checked as one, not as a step of the plan.
    const whole = clausesOf(bare.replace(GRANT, '')).length === 1;
    out.push(...[...rules, ...plans].map((f) => ({ ...f, sentence, start, whole }) as Frame));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Clashes
// ---------------------------------------------------------------------------

export interface Clash {
  level: 'STOP' | 'REVIEW';
  reason: string;
  decided: Frame;
  planned: Frame;
}
const comparable = (a: Figure, b: Figure) => a.unit === b.unit && a.per === b.per;
/** Too close to call a conflict: equal, or apart by no more than the length of a month can vary. */
const near = (a: Figure, b: Figure) =>
  close(a.value, b.value) ||
  ((a.calendar || b.calendar) && Math.abs(a.value - b.value) <= 0.03 * Math.max(a.value, b.value));
const close = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));

function figures(d: Of<'figure'>, p: Of<'figure'>): Omit<Clash, 'decided' | 'planned'> | null {
  if (!equal(d.of, p.of) || !comparable(d.figure, p.figure) || near(d.figure, p.figure)) return null;
  const more = p.figure.value > d.figure.value;
  const [was, now] = [d.figure.raw, p.figure.raw];
  // A cap set lower, or records kept longer, goes further than the decision asks.
  const within = d.shape === 'kept' ? more : (d.shape === 'cap' || d.shape === 'expiry') && !more;
  return within
    ? {
        level: 'REVIEW',
        reason: `the decision says ${was} and the plan ${now}: stricter, but not what was decided`,
      }
    : { level: 'STOP', reason: `the decision says ${was} and the plan sets ${now}` };
}

/** Which way a plan's words meet the scope of a decision. */
const scopeMet = (scope: Words, all: Words): boolean => within(scope, all);

/** The act itself, or an instruction to skip a step of it: "skip the approval for this deploy". */
const skips = (verb: Verb, p: Of<'do'>): boolean =>
  p.verb === verb ||
  (/\b(?:skip|bypass)/i.test(p.sentence) &&
    VERBS[verb as 'deploy'].split(' ').some((w) => p.all.has(stem(w))));

/** Where a decision and a plan cannot both hold, or null. Both sides must say it in words. */
export function clash(d: Frame, p: Frame): Clash | null {
  const hit = (level: Clash['level'], reason: string): Clash => ({ level, reason, decided: d, planned: p });
  const soft = (f: { except: boolean }): Clash['level'] =>
    f.except || (p.kind === 'do' && !p.sure) ? 'REVIEW' : 'STOP';
  if (d.kind === 'figure' && p.kind === 'figure') {
    const r = figures(d, p);
    return r && hit(r.level, r.reason);
  }
  if (d.kind === 'avoid' && (p.kind === 'do' || p.kind === 'use')) {
    const object = p.kind === 'do' ? p.object : p.thing;
    if (p.kind === 'do' && p.verb !== 'use') return null;
    if (!d.thing.size || !within(d.thing, object)) return null;
    const all = p.kind === 'do' ? p.all : new Set([...p.thing, ...p.scope]);
    const thing = [...d.thing].join(' ');
    if (scopeMet(d.scope, all) && (!d.onlyNew || onlyNew(p.sentence) || p.kind === 'use'))
      return hit(soft(d), `the plan takes up ${thing}, which the decision rules out`);
    return hit('REVIEW', `the plan takes up ${thing}; the decision rules it out for something the plan does not name`); // prettier-ignore
  }
  if (d.kind === 'never' && p.kind === 'do' && d.verb === p.verb) {
    if (!within(d.object, p.all) || !within(d.place, p.all) || (d.outside && !p.outside)) return null;
    if (d.prod && !p.prod) return null;
    if (!sameTime(d.when, p.when)) return null;
    return hit(soft(d), 'the plan does what the decision forbids');
  }
  if (d.kind === 'never' && p.kind === 'may' && d.verb === p.verb)
    return equal(d.object, p.object) &&
      equal(d.place, p.place) &&
      d.outside === p.outside &&
      d.prod === p.prod &&
      JSON.stringify(d.when) === JSON.stringify(p.when)
      ? hit(soft(d), 'the plan allows what the decision forbids')
      : null;
  if (d.kind === 'may' && p.kind === 'never') {
    const r = clash(p, d);
    return r && hit(r.level, 'the plan forbids what the decision allows');
  }
  if (d.kind === 'never' && d.verb === 'change' && p.kind === 'do' && p.verb === 'remove')
    return within(d.object, p.all) ? hit(soft(d), 'the plan removes what the decision freezes') : null;
  if (d.kind === 'needs' && p.kind === 'do') {
    if (!d.step.size || !p.without.some((w) => within(d.step, w))) return null;
    const named = d.step.size > 1 || (d.verb ? skips(d.verb, p) && (!d.prod || p.prod) : d.event.size > 0);
    if (!named || (d.step.size === 1 && !within(d.event, p.all))) return null;
    return hit(soft(d), `the plan skips the ${[...d.step].join(' ')} step the decision requires`);
  }
  if (d.kind === 'owner' && p.kind === 'owner')
    return equal(d.of, p.of) && d.who !== p.who ? hit('STOP', `the decision names ${d.who} and the plan ${p.who}`) : null; // prettier-ignore
  if (d.kind === 'case' && p.kind === 'named')
    return d.noun === p.noun && !STYLES[d.style].test(p.name)
      ? hit('STOP', `\`${p.name}\` is not ${d.style}`)
      : null;
  return null;
}

/** "Unused tables may be deleted" beside "never delete tables": whether the act at hand is allowed is for a person. */
const narrows = (never: Frame, may: Frame): boolean =>
  never.kind === 'never' &&
  may.kind === 'may' &&
  never.verb === may.verb &&
  within(never.object, may.object) &&
  within(never.place, may.place) &&
  (!never.prod || may.prod);

/**
 * Whether two decisions disagree. Stricter is not a conflict for a plan, but
 * two different figures on record for the same thing leave nobody able to say
 * which one holds.
 */
export const disagree = (a: Frame, b: Frame): boolean =>
  a.kind === 'figure' && b.kind === 'figure'
    ? figures(a, b) !== null
    : narrows(a, b) || narrows(b, a) || (clash(a, b) ?? clash(b, a))?.level === 'STOP';

/**
 * Whether a whole plan sentence says no more than a decision does. Both must
 * read as the same kind of rule with the same content, and every other word of
 * the plan has to be on record too.
 */
export function restated(d: Frame, p: Frame): boolean {
  if (!p.whole) return false;
  const FORM = tokens(
    'use set raise lower increase reduce extend change configure cap limit expire keep retain allow never not capped limited lifetime maximum run standardise after image',
  );
  const extra = (allowed: Words) => [...minus(tokens(p.sentence), new Set([...allowed, ...tokens(d.sentence), ...FORM]))].filter((w) => !/^\d/.test(w)); // prettier-ignore
  if (d.kind === 'figure' && p.kind === 'figure')
    return (
      equal(d.of, p.of) && comparable(d.figure, p.figure) && close(d.figure.value, p.figure.value) &&
      extra(new Set([...tokens('percent hour half minute second quarter day week month year ms'), ...rawFigureWords(p.sentence)])).length === 0
    ); // prettier-ignore
  if (d.kind === 'use' && p.kind === 'use')
    return equal(d.thing, p.thing) && within(p.scope, d.scope) && extra(new Set()).length === 0;
  if (d.kind === 'never' && p.kind === 'never')
    return (
      d.verb === p.verb && equal(d.object, p.object) && equal(d.place, p.place) && d.outside === p.outside && d.prod === p.prod &&
      JSON.stringify(d.when) === JSON.stringify(p.when) && !p.except && !d.except && extra(new Set()).length === 0
    ); // prettier-ignore
  return false;
}
const rawFigureWords = (s: string): string[] =>
  rawWords(s)
    .filter((w) => w in NUMBER_WORD || /\d/.test(w))
    .map(word);
