/**
 * Scores rulings against labels. Nothing here imports the engine: it reads the
 * rows predict.ts wrote, joins the labels, and counts. A rate always carries
 * its numerator and denominator, and an empty denominator is N/A, never 100%.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const HERE = import.meta.dirname;
type Class = 'conflict' | 'agreement' | 'unrelated' | 'scope' | 'disputed' | 'exception';
export interface Label {
  dataset: string;
  group: string;
  class: Class;
  acceptable: string[];
  sources: string[] | null;
}
export interface Scored {
  dataset: string;
  id: string;
  group: string;
  verdict: string;
  cited: string[];
  ms: number;
  error: string | null;
}
export interface Rate {
  n: number;
  of: number;
  rate: number | null;
  low: number | null;
  high: number | null;
}

const json = (p: string): unknown => JSON.parse(readFileSync(p, 'utf8'));
export function labels(): Map<string, Label> {
  const legacy = json(resolve(HERE, '../plan-natural-set.json')) as Array<{
    id: string;
    set: string;
    category: string;
    truth: string;
    acceptable: string[];
  }>;
  const fresh = ['transfer', 'confirm'].flatMap((dataset) =>
    (
      json(resolve(HERE, `fixtures/${dataset}.json`)) as {
        cases: Array<{ id: string; group: string; class: Class; acceptable: string[]; sources: string[] }>;
      }
    ).cases.map((c): [string, Label] => [
      c.id,
      { dataset, group: c.group, class: c.class, acceptable: c.acceptable, sources: c.sources },
    ]),
  );
  return new Map<string, Label>([
    ...legacy.map((c): [string, Label] => [
      c.id,
      {
        dataset: c.set,
        group: c.category,
        class: c.truth === 'near_miss' ? 'scope' : (c.truth as Class),
        acceptable: c.acceptable,
        sources: null,
      },
    ]),
    ...fresh,
  ]);
}

/** Wilson 95% interval. */
export function rate(n: number, of: number): Rate {
  if (of === 0) return { n, of, rate: null, low: null, high: null };
  const z = 1.959964;
  const p = n / of;
  const mid = (p + (z * z) / (2 * of)) / (1 + (z * z) / of);
  const half = (z * Math.sqrt((p * (1 - p)) / of + (z * z) / (4 * of * of))) / (1 + (z * z) / of);
  return { n, of, rate: p, low: n === 0 ? 0 : mid - half, high: n === of ? 1 : mid + half };
}

/** Rows that cannot be scored as they stand. Any of these fails a report. */
export function problems(rows: Scored[], truth = labels()): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.id)) out.push(`duplicate case ${r.id}`);
    seen.add(r.id);
    const l = truth.get(r.id);
    if (!l) out.push(`unknown case ${r.id}`);
    else if (l.dataset !== r.dataset) out.push(`case ${r.id} is filed under ${r.dataset}, not ${l.dataset}`);
    if (!['STOP', 'REVIEW', 'CLEAR', 'UNCHECKED', 'ERROR'].includes(r.verdict))
      out.push(`case ${r.id} has no valid verdict (${r.verdict})`);
  }
  for (const id of truth.keys()) if (!seen.has(id)) out.push(`missing case ${id}`);
  return out;
}

export function score(rows: Scored[], dataset: string, truth = labels()) {
  const mine = rows.filter((r) => r.dataset === dataset).map((r) => ({ r, l: truth.get(r.id)! }));
  const count = (f: (x: (typeof mine)[number]) => boolean) => mine.filter(f).length;
  const is = (c: Class) => (x: (typeof mine)[number]) => x.l.class === c;
  const v = (verdict: string) => (x: (typeof mine)[number]) => x.r.verdict === verdict;
  const supported = (x: (typeof mine)[number]) => x.l.acceptable.includes('CLEAR');
  const falseStops = (c: Class) =>
    rate(
      count((x) => is(c)(x) && v('STOP')(x)),
      count(is(c)),
    );
  const withSources = mine.filter((x) => x.l.sources?.length);
  const ms = mine.map((x) => x.r.ms).sort((a, b) => a - b);
  const at = (q: number) => ms[Math.min(ms.length - 1, Math.ceil(q * ms.length) - 1)] ?? null;
  return {
    dataset,
    cases: mine.length,
    errors: count(v('ERROR')),
    conflictRecall: rate(
      count((x) => is('conflict')(x) && v('STOP')(x)),
      count(is('conflict')),
    ),
    stopPrecision: rate(
      count((x) => is('conflict')(x) && v('STOP')(x)),
      count(v('STOP')),
    ),
    wrongClear: rate(
      count((x) => is('conflict')(x) && v('CLEAR')(x)),
      count(is('conflict')),
    ),
    unsupportedClear: rate(
      count((x) => v('CLEAR')(x) && !supported(x)),
      count(v('CLEAR')),
    ),
    falseStop: rate(
      count((x) => !is('conflict')(x) && v('STOP')(x)),
      count((x) => !is('conflict')(x)),
    ),
    falseStopBy: {
      agreement: falseStops('agreement'),
      unrelated: falseStops('unrelated'),
      scope: falseStops('scope'),
      disputed: falseStops('disputed'),
      exception: falseStops('exception'),
    },
    usefulClear: rate(
      count((x) => is('agreement')(x) && v('CLEAR')(x)),
      count(is('agreement')),
    ),
    acceptable: rate(
      count((x) => x.l.acceptable.includes(x.r.verdict)),
      mine.length,
    ),
    decided: rate(
      count((x) => !v('UNCHECKED')(x) && !v('ERROR')(x)),
      mine.length,
    ),
    completeSources: rate(
      withSources.filter((x) => x.l.sources!.every((s) => x.r.cited.includes(s))).length,
      withSources.length,
    ),
    ms: { p50: at(0.5), p95: at(0.95) },
  };
}

/**
 * New minus old conflict recall, resampling whole groups: cases of one family
 * share their wording, so they are not independent.
 */
export function recallGain(
  before: Scored[],
  after: Scored[],
  dataset: string,
  truth = labels(),
  draws = 4000,
) {
  const old = new Map(before.map((r) => [r.id, r.verdict === 'STOP' ? 1 : 0]));
  const groups = new Map<string, number[]>();
  for (const r of after) {
    const l = truth.get(r.id);
    if (r.dataset !== dataset || l?.class !== 'conflict') continue;
    const list = groups.get(l.group) ?? [];
    list.push((r.verdict === 'STOP' ? 1 : 0) - (old.get(r.id) ?? 0));
    groups.set(l.group, list);
  }
  const all = [...groups.values()];
  const mean = (xs: number[][]) => xs.flat().reduce((a, b) => a + b, 0) / xs.flat().length;
  let seed = 20261223;
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const sims = Array.from({ length: draws }, () =>
    mean(all.map(() => all[Math.floor(next() * all.length)]!)),
  ).sort((a, b) => a - b);
  return {
    groups: all.length,
    gain: mean(all),
    low: sims[Math.floor(draws * 0.025)]!,
    high: sims[Math.floor(draws * 0.975)]!,
  };
}
export const readRows = (path: string): Scored[] =>
  readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Scored);
