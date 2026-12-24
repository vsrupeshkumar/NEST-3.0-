/**
 * What real reports of this kind look like, learned from FDA adverse event reports (scripts/safety/train.ts).
 * It reads coded fields only: FAERS publishes no narratives.
 */
import model from './model/peers.json';
import { conceptOf } from './lexicon';
import type { SafetyCase, Sex } from './types';

export interface PeerModel {
  trainedOn: number;
  serious: { bias: number; terms: Record<string, number>; age: number[]; many: number; cut: number };
  /** Per ingredient: middle of log10 dose in mg, spread, reports. */
  doses: Record<string, [number, number, number]>;
  /** Terms seen almost only in one sex: share female, reports. */
  sexed: Record<string, [number, number]>;
  drugs: string[];
}
const M = model as unknown as PeerModel;
export const trainedOn = M.trainedOn;

const ageBand = (years: number | null): number =>
  years === null ? 0 : years < 2 ? 1 : years < 18 ? 2 : years < 45 ? 3 : years < 65 ? 4 : years < 80 ? 5 : 6;

/** The log-odds a report is serious, from its coded terms, age band and number of terms. */
export function seriousLogit(m: PeerModel['serious'], terms: string[], years: number | null): number {
  let z = m.bias + (m.age[ageBand(years)] ?? 0) + m.many * Math.min(terms.length, 10);
  for (const t of new Set(terms)) z += m.terms[t] ?? 0;
  return z;
}
export const bands = 7;
export const bandOf = ageBand;

export function seriousChance(c: SafetyCase): { chance: number; because: string } | null {
  const terms = c.reactions.map((r) => r.term);
  const known = terms.filter((t) => t in M.serious.terms);
  if (!known.length) return null;
  const { age, ageUnit = 'year' } = c.patient;
  const years =
    age === undefined ? null : age * { year: 1, month: 1 / 12, week: 7 / 365, day: 1 / 365 }[ageUnit];
  const z = seriousLogit(M.serious, terms, years);
  const why = known.sort((a, b) => M.serious.terms[b]! - M.serious.terms[a]!)[0]!;
  return { chance: 1 / (1 + Math.exp(-z)), because: why };
}

/** Only when the dose is far outside what is ever reported: a slipped decimal or a wrong unit, not a high dose. */
export function doseAmongPeers(
  name: string,
  mg: number,
): { usual: number; times: number; more: boolean; reports: number } | null {
  const d = M.doses[name.trim().toLowerCase()];
  if (!d) return null;
  const off = Math.log10(mg) - d[0];
  if (Math.abs(off) < 1 || Math.abs(off) < 3.5 * d[1]) return null;
  return {
    usual: Number((10 ** d[0]).toPrecision(2)),
    times: Math.round(10 ** Math.abs(off)),
    more: off > 0,
    reports: d[2],
  };
}

export function sexChance(c: SafetyCase): { sex: Sex; chance: number; because: string } | null {
  for (const r of c.reactions) {
    const s = M.sexed[r.term];
    if (s) return { sex: s[0] > 0.5 ? 'female' : 'male', chance: Math.max(s[0], 1 - s[0]), because: r.term };
  }
  return null;
}

/** International names the American data writes in another way, or seldom. */
const INN =
  'salbutamol paracetamol adrenaline noradrenaline pethidine rifampicin glibenclamide ciclosporin furosemide frusemide bendroflumethiazide flucloxacillin aciclovir clavulanate lignocaine simeticone levothyroxine metamizole nimesulide teicoplanin gliclazide vildagliptin perindopril indapamide bisoprolol zopiclone domperidone betahistine glimepiride aceclofenac telmisartan'.split(
    ' ',
  );
const DRUGS = new Set([...M.drugs, ...INN]);
/** Endings that international names give to a family of drugs, so a drug too new for the list is still seen as one. */
const STEM =
  /^[a-z]{3,}(?:[lmntvz][iu]mab|tinib|ciclib|parib|rafenib|zomib|platin|taxel|rubicin|oxacin|cycline|conazole|prazole|vastatin|sartan|dipine|gliptin|gliflozin|glutide|azepam|triptan|navir|tegravir|ciclovir|oxetine|setron|parin|xaban|penem|limus|trexate|trexed)$/;
/** Everyday words that are also in the drug list, and substances measured in blood. */
export const isKnownDrug = (w: string): boolean => DRUGS.has(w.toLowerCase());
export function knownDrugsIn(text: string): Array<{ name: string; start: number; end: number }> {
  const out: Array<{ name: string; start: number; end: number }> = [];
  for (const m of text.matchAll(/[A-Za-z][A-Za-z-]{4,}(?:\s+acid)?/g)) {
    const w = m[0].toLowerCase();
    const name = DRUGS.has(w) || STEM.test(w) ? w : DRUGS.has(w.split(/\s/)[0]!) ? w.split(/\s/)[0]! : null;
    if (name && !conceptOf(name)) out.push({ name, start: m.index, end: m.index + name.length });
  }
  return out;
}
