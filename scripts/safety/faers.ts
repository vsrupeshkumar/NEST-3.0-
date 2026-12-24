/**
 * Real adverse event reports from the FDA's quarterly files (public domain), cut down to the coded fields the
 * swarm reads. FAERS publishes no narratives, so it teaches and tests only the parts that read coded fields.
 *
 *   https://fis.fda.gov/content/Exports/faers_ascii_2025q4.zip   (unzip the ASCII folder)
 */
import { createReadStream, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export interface Report {
  caseId: string;
  serious: boolean;
  /** DE death, LT life-threatening, HO hospital, DS disability, CA congenital, RI intervention, OT other. */
  outcomes: string[];
  sex: 'F' | 'M' | null;
  years: number | null;
  terms: string[];
  /** Ingredient, dose in mg if it was given as a weight. */
  drugs: Array<[string, number | null]>;
}
const YEARS: Record<string, number> = { DEC: 10, YR: 1, MON: 1 / 12, WK: 7 / 365, DY: 1 / 365, HR: 1 / 8760 };
const MG: Record<string, number> = { G: 1000, GM: 1000, MG: 1, UG: 0.001, MCG: 0.001 };
const SALT =
  /\s+(?:HYDROCHLORIDE|SODIUM|POTASSIUM|CALCIUM|MESYLATE|MALEATE|TARTRATE|SULFATE|PHOSPHATE|FUMARATE|SUCCINATE|BESYLATE|ACETATE|CITRATE|BROMIDE|HYDROBROMIDE|MAGNESIUM|DIHYDRATE|MONOHYDRATE|TRIHYDRATE|ANHYDROUS|HEMIHYDRATE|MEDOXOMIL|ETEXILATE|DISODIUM|TOSYLATE|NITRATE|OXALATE|PALMITATE|DIPROPIONATE|PROPIONATE|FUROATE|VALERATE)\b/g;
export const plainName = (s: string): string =>
  s
    .toUpperCase()
    .replace(SALT, '')
    .replace(/-[A-Z]{4}$/, '')
    .trim();

async function eachRow(
  folder: string,
  table: string,
  f: (get: (col: string) => string) => void,
): Promise<void> {
  const file = readdirSync(folder).find(
    (x) => x.toUpperCase().startsWith(table) && x.toLowerCase().endsWith('.txt'),
  );
  if (!file) throw new Error(`no ${table} file in ${folder}`);
  let at: Record<string, number> | null = null;
  for await (const line of createInterface({ input: createReadStream(join(folder, file), 'latin1') })) {
    const cells = line.split('$');
    if (!at) at = Object.fromEntries(cells.map((c, i) => [c.trim().toLowerCase(), i]));
    else f((col) => cells[at![col]!] ?? '');
  }
}

/** Every report of a quarter, the newest version of each case, and how often each product name is used. */
export async function readQuarter(
  folder: string,
): Promise<{ reports: Report[]; products: Map<string, number> }> {
  const byId = new Map<string, Report & { version: number }>();
  const newest = new Map<string, string>();
  await eachRow(folder, 'DEMO', (g) => {
    const [id, caseId, version] = [g('primaryid'), g('caseid'), Number(g('caseversion'))];
    const before = newest.get(caseId);
    if (before && byId.get(before)!.version >= version) return;
    if (before) byId.delete(before);
    newest.set(caseId, id);
    const age = g('age') === '' ? NaN : Number(g('age')) * (YEARS[g('age_cod') || 'YR'] ?? NaN);
    byId.set(id, {
      caseId, version, serious: false, outcomes: [], sex: g('sex') === 'F' || g('sex') === 'M' ? (g('sex') as 'F' | 'M') : null,
      years: age >= 0 && age < 120 ? Math.round(age * 100) / 100 : null, terms: [], drugs: [],
    }); // prettier-ignore
  });
  const products = new Map<string, number>();
  await Promise.all([
    eachRow(folder, 'OUTC', (g) => {
      const r = byId.get(g('primaryid'));
      if (r) [r.serious] = [true, r.outcomes.push(g('outc_cod'))];
    }),
    eachRow(folder, 'REAC', (g) => {
      byId.get(g('primaryid'))?.terms.push(g('pt'));
    }),
    eachRow(folder, 'DRUG', (g) => {
      const r = byId.get(g('primaryid'));
      if (!r) return;
      const mg = Number(g('dose_amt')) * (MG[g('dose_unit').toUpperCase()] ?? NaN);
      const name = plainName(g('prod_ai') || g('drugname'));
      if (r.drugs.length < 20) r.drugs.push([name, mg > 0 ? mg : null]);
      const said = plainName(g('drugname').replace(/\s*[[(].*/, ''));
      products.set(said, (products.get(said) ?? 0) + 1);
    }),
  ]);
  return { reports: [...byId.values()].filter((r) => r.terms.length > 0), products };
}
