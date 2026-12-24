/**
 * Learn what real reports look like from one quarter, and test it on a later one.
 *
 *   npx vite-node scripts/safety/train-peers.ts <2025q4 folder> <2026q2 folder>
 *
 * Writes the model to src/safety/model/peers.json and a sample of the later quarter to
 * benchmarks/safety/faers/later.jsonl.gz, so the figures can be worked out again without the download.
 */
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { bandOf, bands, type PeerModel } from '../../src/safety/peers';
import { readQuarter, type Report } from './faers';

const [learnFrom, testOn] = process.argv.slice(2);
if (!learnFrom || !testOn) throw new Error('give the two folders');
const [{ reports: train, products }, { reports: later }] = await Promise.all([
  readQuarter(learnFrom),
  readQuarter(testOn),
]);

/** Terms that state the seriousness instead of predicting it would make the test too easy to mean anything. */
const COMMON = 40;
const times = new Map<string, number>();
for (const r of train) for (const t of new Set(r.terms)) times.set(t, (times.get(t) ?? 0) + 1);
const vocab = [...times].filter(([, n]) => n >= COMMON).map(([t]) => t);

function learnSerious(rows: Report[]): PeerModel['serious'] {
  const at = new Map(vocab.map((t, i) => [t, i]));
  const w = new Float64Array(vocab.length);
  const g2 = new Float64Array(vocab.length).fill(1e-6);
  const age = new Float64Array(bands);
  const ageG = new Float64Array(bands).fill(1e-6);
  let [bias, biasG, many, manyG] = [0, 1e-6, 0, 1e-6];
  const x = rows.map((r) => ({
    y: r.serious ? 1 : 0, b: bandOf(r.years), n: Math.min(r.terms.length, 10),
    t: [...new Set(r.terms)].flatMap((t) => at.get(t) ?? []),
  })); // prettier-ignore
  // Adagrad with a little pull to zero. The order is shuffled by a fixed stride, so a run can be repeated.
  const stride = 7919;
  for (let pass = 0; pass < 6; pass++)
    for (let k = 0; k < x.length; k++) {
      const r = x[(k * stride + pass) % x.length]!;
      let z = bias + age[r.b]! + many * r.n;
      for (const i of r.t) z += w[i]!;
      const e = 1 / (1 + Math.exp(-z)) - r.y;
      const step = (g: number, sum: number): number => (0.15 * g) / Math.sqrt(sum);
      bias -= step(e, (biasG += e * e));
      ageG[r.b]! += e * e;
      age[r.b]! -= step(e, ageG[r.b]!);
      const m = e * r.n * 0.1;
      many -= 0.1 * step(m, (manyG += m * m));
      for (const i of r.t) {
        const g = e + 1e-4 * w[i]!;
        g2[i]! += g * g;
        w[i]! -= step(g, g2[i]!);
      }
    }
  const r2 = (n: number): number => Math.round(n * 100) / 100;
  return {
    bias: r2(bias),
    age: [...age].map(r2),
    many: Math.round(many * 1e4) / 1e4,
    cut: 0.9,
    terms: Object.fromEntries(vocab.map((t, i) => [t, r2(w[i]!)])),
  };
}

const doses = new Map<string, number[]>();
const sexes = new Map<string, [number, number]>();
const drugCount = new Map<string, number>();
for (const r of train) {
  for (const [name, mg] of r.drugs) {
    drugCount.set(name, (drugCount.get(name) ?? 0) + 1);
    if (mg !== null && !name.includes('\\'))
      (doses.get(name) ?? doses.set(name, []).get(name)!).push(Math.log10(mg));
  }
  if (r.sex)
    for (const t of new Set(r.terms)) {
      const s = sexes.get(t) ?? sexes.set(t, [0, 0]).get(t)!;
      s[r.sex === 'F' ? 0 : 1]++;
    }
}
/** One case told in hundreds of reports can make any term look female. Only terms of the body's own sex count. */
const OF_ONE_SEX =
  /pregnan|uter|ovar|vagin|vulv|menstr|menorrh|menopaus|abort|birth|labour|deliver|cervix|cervical (?:dys|incomp)|gynae|foet|placent|lactat|prostat|testic|testis|erect|peni(?:s|le)|ejac|priap|sperm|epidid|scrot|semen/i;
const middle = (xs: number[], q: number): number => xs[Math.floor((xs.length - 1) * q)]!;
const NOT_A_DRUG =
  /^(?:OXYGEN|WATER|ALCOHOL|ETHANOL|SODIUM|POTASSIUM|GLUCOSE|CREATININE|CALCIUM|MAGNESIUM|NITROGEN|TOBACCO|NICOTINE|CAFFEINE|HUMAN|OTHER|UNKNOWN|UNSPECIFIED|DEVICE|VITAMINS?|HERBALS?|VACCINE|IMMUNE|GLOBULIN|PLASMA|PLATELETS?|CORTISOL|TESTOSTERONE|HYDROCORTISONE SODIUM|SUPPLEMENTS?|MINERALS?|ANTIBIOTICS?|STEROIDS?|BLOOD|PROTEIN|SUGAR|HONEY|ALOE|CREAM|POWDER|LOTION|DAILY|ULTRA|TOTAL|ADVANCED|INVESTIGATIONAL|PLACEBO|TREATMENT|BLINDED|STUDY|SILVER|CARBON|DIOXIDE|FISH OIL|COFFEE)$/;
const names = new Set<string>();
for (const [n, k] of [...drugCount]
  .filter(([, k]) => k >= 60)
  .concat([...products].filter(([, k]) => k >= 60)))
  for (const part of n.split('\\')) {
    const plain = part.trim();
    if (k >= 60 && /^[A-Z]{5,}(?: ACID)?$/.test(plain) && !NOT_A_DRUG.test(plain))
      names.add(plain.toLowerCase());
  }

const model: PeerModel = {
  trainedOn: train.length,
  serious: learnSerious(train),
  doses: Object.fromEntries(
    [...doses].filter(([, xs]) => xs.length >= 100).map(([n, xs]) => {
      xs.sort((a, b) => a - b);
      const spread = Math.max(0.15, (middle(xs, 0.95) - middle(xs, 0.05)) / 3.29);
      return [n.toLowerCase(), [Math.round(middle(xs, 0.5) * 1000) / 1000, Math.round(spread * 1000) / 1000, xs.length]];
    }),
  ),
  sexed: Object.fromEntries(
    [...sexes].filter(([_t, [f, m]]) => f + m >= 60 && OF_ONE_SEX.test(_t) && Math.max(f, m) / (f + m) >= 0.97).map(([t, [f, m]]) => [t, [Math.round((f / (f + m)) * 1000) / 1000, f + m]]),
  ),
  drugs: [...names].sort(),
}; // prettier-ignore
writeFileSync('src/safety/model/peers.json', JSON.stringify(model));

const seen = new Set(train.map((r) => r.caseId));
const fresh = later.filter((r) => !seen.has(r.caseId));
const step = fresh.length / 30_000;
const sample = Array.from({ length: 30_000 }, (_, i) => fresh[Math.floor(i * step)]!);
const lines = sample.map((r) =>
  JSON.stringify([r.serious ? 1 : 0, r.outcomes, r.sex, r.years, r.terms.slice(0, 30), r.drugs.slice(0, 10)]),
);
writeFileSync('benchmarks/safety/faers/later.jsonl.gz', gzipSync(lines.join('\n'), { level: 9 }));
console.log({
  learnedFrom: train.length, laterReports: later.length, laterNotSeenBefore: fresh.length, terms: vocab.length,
  doses: Object.keys(model.doses).length, sexed: Object.keys(model.sexed).length, drugs: names.size,
}); // prettier-ignore
