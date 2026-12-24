/**
 * How good is the swarm on this file, and how much does it leave behind? Known slips are hidden in copies of the
 * person's own cases, and the swarm is run on the copies. The share it finds says how many real errors are likely still
 * in the file after the ones it did find: if it finds two of three, one real error found stands for one and a half.
 * Software teams call this error seeding (Mills, 1972). The real cases are never changed.
 *
 * A slip is only planted where the narrative plainly says the right value, so that a careful reader could see it.
 */
import { fieldOf, type Signal } from './reader';
import { standardChecks } from './standard';
import { AGENT_NAMES, runSwarm, JUDGE, type Ruled } from './swarm';
import type { Action, Kind, Outcome, SafetyCase } from './types';

export interface Plant {
  kind: Kind;
  field: string;
  /** What was done, in words. */
  slip: string;
  case: SafetyCase;
}

/** Same words in, same number out, so that a file is always tested with the same slips. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
export function dice(seed: string): () => number {
  let a = hash(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const says = (text: string, x: string | number): boolean =>
  new RegExp(`(?<![\\w.,])${String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w]|[.,]\\d)`, 'i').test(
    text,
  );
const swapDigits = (n: number): number => {
  const other = Number([...String(n)].reverse().join(''));
  return n >= 10 && n < 100 && other >= 10 && Math.abs(other - n) >= 9 ? other : n > 60 ? n - 10 : n + 10;
};
const LIKE: Partial<Record<Action, RegExp>> = {
  withdrawn: /\b(?:stopp|discontinu|withdr|withheld|ceas)/i,
  'dose-reduced': /\b(?:reduc|lower|halv|cut)/i,
};
const ENDED: Partial<Record<Outcome, { said: RegExp; to: Outcome }>> = {
  recovered: { said: /\b(?:resolv|recover|cleared|disappear|subsid)/i, to: 'not-recovered' },
  fatal: { said: /\b(?:died|death|passed away|fatal|succumb)/i, to: 'recovering' },
  'not-recovered': { said: /\b(?:persist|not (?:resolv|recover)|ongoing|remain)/i, to: 'recovered' },
};

/** Every slip that could be planted in this case. */
export function plantsIn(c: SafetyCase, terms: readonly string[] = []): Plant[] {
  const text = c.narrative;
  const out: Plant[] = [];
  const add = (kind: Kind, field: string, slip: string, change: (x: SafetyCase) => void): void => {
    const copy = structuredClone(c);
    change(copy);
    // A slip that the standard checks see is not a hidden one.
    if (standardChecks(copy).length === 0) out.push({ kind, field, slip, case: copy });
  };
  const { age, sex } = c.patient;
  if (age !== undefined && age >= 10 && (c.patient.ageUnit ?? 'year') === 'year' && new RegExp(`\\b${age}\\s*-?\\s*(?:y|year)`, 'i').test(text))
    add('patient', 'patient.age', `Age ${age} entered as ${swapDigits(age)}`, (x) => (x.patient.age = swapDigits(age))); // prettier-ignore
  if (sex && (sex === 'male' ? /\b(?:man|male|boy|gentleman|mr)\b/i : /\b(?:woman|female|girl|lady|mrs|ms)\b/i).test(text))
    add('patient', 'patient.sex', `Sex entered as ${sex === 'male' ? 'female' : 'male'}`, (x) => (x.patient.sex = sex === 'male' ? 'female' : 'male')); // prettier-ignore
  c.drugs.forEach((d, i) => {
    if (d.dose !== undefined && says(text, d.dose))
      add('dose', `drugs.${i}.dose`, `${d.name} ${d.dose} ${d.unit ?? ''} entered as ${d.dose * 10}`, (x) => (x.drugs[i]!.dose = d.dose! * 10)); // prettier-ignore
    if (d.action && LIKE[d.action]?.test(text))
      add('action', `drugs.${i}.action`, `${d.name}: entered as continued`, (x) => (x.drugs[i]!.action = 'not-changed')); // prettier-ignore
    if (d.role === 'concomitant' && says(text, d.name))
      add('drug', 'drugs', `${d.name} left out`, (x) => x.drugs.splice(i, 1));
    const year = d.start?.slice(0, 4);
    if (d.start && says(text, year!))
      add('timeline', `drugs.${i}.start`, `Start of ${d.name} entered a year early`, (x) => (x.drugs[i]!.start = `${Number(year) - 1}${d.start!.slice(4)}`)); // prettier-ignore
  });
  c.reactions.forEach((r, i) => {
    const end = r.outcome && ENDED[r.outcome];
    if (end && end.said.test(text))
      add('outcome', `reactions.${i}.outcome`, `${r.term}: entered as ${end.to.replace('-', ' ')}`, (x) => (x.reactions[i]!.outcome = end.to)); // prettier-ignore
    if (!says(text, r.term)) return;
    if (c.reactions.length > 1)
      add('missing-event', 'reactions', `${r.term} left out`, (x) => x.reactions.splice(i, 1));
    const wrong = terms.filter((t) => !says(text, t) && !c.reactions.some((y) => y.term === t));
    const other = wrong[hash(`${c.id}${r.term}`) % Math.max(1, wrong.length)];
    if (other)
      add('coding', `reactions.${i}.term`, `${r.term} entered as ${other}`, (x) => {
        x.reactions[i]!.term = other;
        delete x.reactions[i]!.verbatim;
      });
  });
  (c.tests ?? []).forEach((t, i) => {
    if (says(text, t.value))
      add('lab', `tests.${i}.value`, `${t.name} ${t.value} entered as ${t.value * 10}`, (x) => (x.tests![i]!.value = t.value * 10)); // prettier-ignore
  });
  if (c.criteria.hospitalisation && /\b(?:admitted|admission|hospitali[sz]|inpatient)/i.test(text))
    add('seriousness', 'criteria.hospitalisation', 'Hospital stay not ticked', (x) => {
      delete x.criteria.hospitalisation;
      x.serious = Object.values(x.criteria).some(Boolean);
    });
  return out;
}

const PER_CASE = 2;
/** At most two slips to a case, each in its own copy, with the kinds as even as the file allows. */
export function plantAll(cases: readonly SafetyCase[], most = 200): Plant[] {
  const terms = [...new Set(cases.flatMap((c) => c.reactions.map((r) => r.term)))].sort();
  const next = dice(`plants ${cases.length}`);
  const order = [...cases].map((c) => [next(), c] as const).sort((a, b) => a[0] - b[0]);
  const used = new Map<Kind, number>();
  const out: Plant[] = [];
  for (const [, c] of order) {
    if (c.narrative.trim().split(/\s+/).length < 8) continue;
    const can = plantsIn(c, terms);
    for (let k = 0; k < PER_CASE && can.length && out.length < most; k++) {
      can.sort((a, b) => (used.get(a.kind) ?? 0) - (used.get(b.kind) ?? 0));
      const p = can.shift()!;
      used.set(p.kind, (used.get(p.kind) ?? 0) + 1);
      out.push(p);
    }
  }
  return out;
}

const place = (field: string): string => (/^(?:criteria|serious)/.test(field) ? 'serious' : fieldOf(field));
const isTerm = (k: Kind): boolean => k === 'coding' || k === 'missing-event';
/** The finding that names the slip and was not there before it was planted. */
export function foundBy(p: Plant, before: readonly Ruled[], after: readonly Ruled[]): Ruled | null {
  const old = new Set(before.map((f) => `${f.agent}|${f.field}|${f.claim}`));
  return (
    after.find(
      (f) =>
        !old.has(`${f.agent}|${f.field}|${f.claim}`) &&
        (place(f.field) === place(p.field) || (isTerm(f.kind) && isTerm(p.kind)) || f.kind === p.kind),
    ) ?? null
  );
}

export interface Tried {
  plant: Plant;
  found: string | null;
}
/** Runs the swarm on one copy. The reader's signals are for the original and for the copy. */
export function tryPlant(
  p: Plant,
  original: SafetyCase,
  read: { before: Signal[]; after: Signal[] } | null = null,
): Tried {
  const before = runSwarm(original, [], JUDGE, read?.before ?? null).findings;
  const f = foundBy(p, before, runSwarm(p.case, [], JUDGE, read?.after ?? null).findings);
  return { plant: p, found: f && AGENT_NAMES[f.agent] };
}

export interface Estimate {
  planted: number;
  found: number;
  /** By kind: planted, found. */
  kinds: Array<{ kind: Kind; planted: number; found: number }>;
  /** Real errors the swarm has pointed at so far: what a person confirmed, and the chance of what nobody has decided. */
  pointed: number;
  /** Real errors that are likely still in the file, and the 90% range. A floor: planted slips are easier than real ones. */
  left: number;
  between: [number, number];
}
/**
 * `byRules` is the share of `pointed` that the agents find without the language reader. The slips are planted for those
 * agents alone, so only what they found can be scaled up; what the reader added is then taken off.
 */
export function estimate(tried: readonly Tried[], byRules: number, pointed: number): Estimate | null {
  const planted = tried.length;
  const found = tried.filter((t) => t.found).length;
  // Too few to say anything, or nothing found, and then the file could hold any number.
  if (planted < 20 || found === 0) return null;
  const share = found / planted;
  const all = byRules / share;
  // How many it misses varies by luck, and so does the share it was measured at.
  const spread = 1.645 * Math.sqrt((byRules * (1 - share)) / share ** 2 + (all ** 2 * (1 - share)) / found);
  const over = (x: number): number => Math.max(0, x - pointed);
  const kinds = [...new Set(tried.map((t) => t.plant.kind))].sort().map((kind) => {
    const mine = tried.filter((t) => t.plant.kind === kind);
    return { kind, planted: mine.length, found: mine.filter((t) => t.found).length };
  });
  return {
    planted,
    found,
    kinds,
    pointed,
    left: over(all),
    between: [over(all - spread), over(all + spread)],
  };
}
