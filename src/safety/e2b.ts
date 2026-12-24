/**
 * Reads the file a safety database exports: ICH E2B(R2) XML (`ichicsr`), or cases as JSON. Codes are the ones in the
 * E2B(R2) specification. What the swarm does not read is left out, and what cannot be read is said, never guessed.
 */
import type { Action, Criterion, Drug, Outcome, Reaction, Role, SafetyCase } from './types';

export interface Imported {
  cases: SafetyCase[];
  /** What was not read, in words for the person who chose the file. */
  problems: string[];
}

interface Node {
  tag: string;
  text: string;
  kids: Node[];
}
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string): string =>
  s.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, hex?: string, dec?: string, name?: string) => {
    if (name) return ENTITY[name] ?? all;
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

/** Elements and text only. Declared entities are never expanded, so a file cannot make it fetch or blow up. */
export function readXml(xml: string): Node {
  const root: Node = { tag: '', text: '', kids: [] };
  const open: Node[] = [root];
  const token =
    /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\]\s*)?>|<(\/?)([\w:.-]+)((?:\s[^<>]*?)?)(\/?)>|([^<]+)/g;
  let end = 0;
  for (const m of xml.matchAll(token)) {
    if (m.index !== end) break;
    end = m.index + m[0].length;
    const at = open.at(-1)!;
    if (m[1] !== undefined) at.text += m[1];
    else if (m[6] !== undefined) at.text += decode(m[6]);
    else if (m[3]) {
      const tag = m[3].toLowerCase().replace(/^.*:/, '');
      if (m[2]) {
        if (at.tag !== tag || open.length === 1) throw new Error(`</${m[3]}> closes nothing`);
        open.pop();
      } else {
        const node: Node = { tag, text: '', kids: [] };
        at.kids.push(node);
        if (!m[5]) open.push(node);
      }
    }
  }
  if (end !== xml.length || open.length > 1) throw new Error('the file breaks off or is not XML');
  return root;
}

const all = (n: Node | undefined, tag: string): Node[] => (n ? n.kids.filter((k) => k.tag === tag) : []);
const sub = (n: Node | undefined, tag: string): Node | undefined => n?.kids.find((k) => k.tag === tag);
const text = (n: Node | undefined, tag: string): string | undefined => sub(n, tag)?.text.trim() || undefined;
const number = (n: Node | undefined, tag: string): number | undefined => {
  const t = text(n, tag);
  const x = t === undefined ? NaN : Number(t.replace(',', '.'));
  return Number.isFinite(x) ? x : undefined;
};
/** A whole day only. "June 2026" is not one, and is left out rather than turned into the 1st. */
const day = (n: Node | undefined, tag: string): string | undefined => {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(text(n, tag) ?? '');
  return m ? `${m[1]}-${m[2]}-${m[3]}` : undefined;
};
const code = <T>(table: Record<string, T>, value: string | undefined): T | undefined =>
  value === undefined ? undefined : table[value.replace(/^0+(?=\d)/, '')];
/** Drops what was not told, so a missing field stays missing. */
const told = <T extends object>(o: { [K in keyof T]: T[K] | undefined }): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

export const OUTCOMES: Record<string, Outcome> = {
  1: 'recovered', 2: 'recovering', 3: 'not-recovered', 4: 'recovered-with-sequelae', 5: 'fatal', 6: 'unknown',
}; // prettier-ignore
export const ACTIONS: Record<string, Action> = {
  1: 'withdrawn', 2: 'dose-reduced', 3: 'dose-increased', 4: 'not-changed', 5: 'unknown', 6: 'not-applicable',
}; // prettier-ignore
export const ROLES: Record<string, Role> = { 1: 'suspect', 2: 'concomitant', 3: 'interacting' };
export const UNITS: Record<string, string> = {
  1: 'kg',
  2: 'g',
  3: 'mg',
  4: 'mcg',
  5: 'ng',
  7: 'mg/kg',
  12: 'ml',
  25: 'IU',
};
export const ROUTES: Record<string, string> = {
  30: 'intramuscular', 40: 'intravenous', 41: 'intravenous', 42: 'intravenous', 45: 'nasal', 47: 'ophthalmic', 48: 'oral',
  54: 'rectal', 55: 'inhalation', 58: 'subcutaneous', 60: 'sublingual', 61: 'topical', 62: 'transdermal',
}; // prettier-ignore
const AGES = { 801: 'year', 802: 'month', 803: 'week', 804: 'day' } as const;
export const REPORTERS = {
  1: 'physician', 2: 'pharmacist', 3: 'other-health-professional', 4: 'lawyer', 5: 'consumer',
} as const; // prettier-ignore
export const CRITERIA_TAGS: Record<Criterion, string> = {
  death: 'seriousnessdeath', lifeThreatening: 'seriousnesslifethreatening', hospitalisation: 'seriousnesshospitalization',
  disability: 'seriousnessdisabling', congenital: 'seriousnesscongenitalanomali', otherImportant: 'seriousnessother',
}; // prettier-ignore

/** "2 doses every 1 day" in the words a person would enter. */
function rhythm(
  doses: number | undefined,
  every: number | undefined,
  unit: string | undefined,
): string | undefined {
  if (!doses || !every || !unit) return undefined;
  const name = { 802: 'month', 803: 'week', 804: 'day', 805: 'hour' }[unit];
  if (!name) return undefined;
  if (name === 'hour') return doses === 1 ? `every ${every} hours` : undefined;
  const times = doses === 1 ? 'once' : doses === 2 ? 'twice' : `${doses} times`;
  if (every === 1) return `${times} ${name === 'day' ? 'daily' : `a ${name}`}`;
  return doses === 1 ? `every ${every} ${name}s` : undefined;
}

function drugOf(n: Node): Drug {
  const unit = code(UNITS, text(n, 'drugstructuredosageunit'));
  const dose = number(n, 'drugstructuredosagenumb');
  return told<Drug>({
    name: text(n, 'medicinalproduct') ?? text(sub(n, 'activesubstance'), 'activesubstancename') ?? '',
    role: code(ROLES, text(n, 'drugcharacterization')) ?? 'suspect',
    indication: text(n, 'drugindication'),
    // A dose in a unit it does not know would only be compared wrongly.
    dose: unit ? dose : undefined,
    unit: dose === undefined ? undefined : unit,
    frequency: rhythm(
      number(n, 'drugseparatedosagenumb'),
      number(n, 'drugintervaldosageunitnumb'),
      text(n, 'drugintervaldosagedefinition'),
    ),
    route: code(ROUTES, text(n, 'drugadministrationroute')),
    start: day(n, 'drugstartdate'),
    stop: day(n, 'drugenddate'),
    action: code(ACTIONS, text(n, 'actiondrug')),
  });
}
function caseOf(n: Node, i: number): SafetyCase {
  const p = sub(n, 'patient');
  const ageUnit = AGES[text(p, 'patientonsetageunit') as unknown as keyof typeof AGES];
  const criteria = Object.fromEntries(
    Object.entries(CRITERIA_TAGS).filter(([, tag]) => text(n, tag) === '1').map(([k]) => [k, true]),
  ); // prettier-ignore
  return told<SafetyCase>({
    id: text(n, 'safetyreportid') ?? `Case ${i + 1}`,
    received: day(n, 'receivedate') ?? day(n, 'receiptdate') ?? '',
    country: text(n, 'occurcountry') ?? text(n, 'primarysourcecountry'),
    reporter: code(REPORTERS, text(sub(n, 'primarysource'), 'qualification')),
    patient: told<SafetyCase['patient']>({
      age: ageUnit && number(p, 'patientonsetage'),
      ageUnit,
      sex: code({ 1: 'male' as const, 2: 'female' as const }, text(p, 'patientsex')),
      weightKg: number(p, 'patientweight'),
    }),
    drugs: all(p, 'drug').map(drugOf),
    reactions: all(p, 'reaction').map((r) =>
      told<Reaction>({
        term:
          text(r, 'reactionmeddrapt') ??
          text(r, 'reactionmeddrallt') ??
          text(r, 'primarysourcereaction') ??
          '',
        verbatim: text(r, 'primarysourcereaction'),
        onset: day(r, 'reactionstartdate'),
        end: day(r, 'reactionenddate'),
        outcome: code(OUTCOMES, text(r, 'reactionoutcome')),
      }),
    ),
    serious: text(n, 'serious') === '1',
    criteria,
    tests: all(p, 'test').flatMap((t) => {
      const [name, value, unit] = [text(t, 'testname'), number(t, 'testresult'), text(t, 'testunit')];
      if (!name || value === undefined || !unit) return [];
      const [low, high] = [number(t, 'lowtestrange'), number(t, 'hightestrange')];
      return [
        told<NonNullable<SafetyCase['tests']>[number]>({
          name,
          value,
          unit,
          low,
          high,
          date: day(t, 'testdate'),
        }),
      ];
    }),
    narrative: text(sub(p, 'summary'), 'narrativeincludeclinical') ?? '',
  });
}

/** What makes a case impossible to check, or nothing. */
export function unusable(c: Partial<SafetyCase>): string | undefined {
  const { drugs, reactions, tests } = c;
  if (!Array.isArray(drugs) || !drugs.length || drugs.some((d) => typeof d?.name !== 'string' || !d.name))
    return 'The case needs a list called drugs, and each drug needs a name.';
  if (
    !Array.isArray(reactions) ||
    !reactions.length ||
    reactions.some((r) => typeof r?.term !== 'string' || !r.term)
  )
    return 'The case needs a list called reactions, and each reaction needs a term.';
  if (
    tests !== undefined &&
    (!Array.isArray(tests) ||
      tests.some(
        (t) => typeof t?.name !== 'string' || typeof t.value !== 'number' || typeof t.unit !== 'string',
      ))
  )
    return 'Each test needs a name, a number called value, and a unit.';
  return undefined;
}
/** A case as typed or read from JSON, with what is missing filled in as missing. */
export function completed(c: Partial<SafetyCase>, id: string, today: string): SafetyCase {
  return {
    ...c, id: String(c.id ?? id), received: typeof c.received === 'string' ? c.received : today, patient: c.patient ?? {},
    criteria: c.criteria ?? {}, serious: Boolean(c.serious), drugs: c.drugs!, reactions: c.reactions!,
    narrative: typeof c.narrative === 'string' ? c.narrative : '',
  }; // prettier-ignore
}

export function readCases(file: string, today: string): Imported {
  const body = file.replace(/^\uFEFF/, '').trim();
  const problems: string[] = [];
  let found: Array<Partial<SafetyCase>>;
  if (body.startsWith('<')) {
    if (/<(?:\w+:)?(?:MCCI_IN200100UV01|PORR_IN049016UV)\b/.test(body))
      return {
        cases: [],
        problems: ['This is an E2B(R3) file. It reads E2B(R2) for now: export the cases as R2, or as JSON.'],
      };
    let root: Node;
    try {
      root = readXml(body);
    } catch (e) {
      return { cases: [], problems: [`It cannot read this file: ${(e as Error).message}.`] };
    }
    found = all(sub(root, 'ichicsr') ?? root, 'safetyreport').map(caseOf);
  } else {
    try {
      const json = JSON.parse(body) as unknown;
      found = (Array.isArray(json) ? json : [json]) as Array<Partial<SafetyCase>>;
    } catch {
      return { cases: [], problems: ['This is neither E2B(R2) XML nor JSON.'] };
    }
  }
  if (!found.length) problems.push('There is no case in this file.');
  const cases = new Map<string, SafetyCase>();
  found.forEach((c, i) => {
    const wrong = c && typeof c === 'object' ? unusable(c) : 'It is not a case.';
    if (wrong) return void problems.push(`${c?.id ?? `Case ${i + 1}`} was left out. ${wrong}`);
    const whole = completed(c, `Case ${i + 1}`, today);
    if (cases.has(whole.id)) problems.push(`${whole.id} is in the file twice. The first one was kept.`);
    else cases.set(whole.id, whole);
  });
  return { cases: [...cases.values()], problems };
}
