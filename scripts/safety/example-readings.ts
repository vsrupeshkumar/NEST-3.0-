/**
 * The language reader's answers for the example file, kept so that the example shows them without a download. A case
 * whose statements are the same as in the learning set is not read twice.
 *
 *   npx vite-node scripts/safety/example-readings.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { readCases } from '../../src/safety/e2b';
import { loadLanguageModel, type LanguageModel } from '../../src/safety/language-model';
import { statementsOf } from '../../src/safety/statements';
import type { Labelled } from './score';

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const known = JSON.parse(readFileSync('benchmarks/safety/blind/training-i.json', 'utf8')) as Labelled[];
const { leans } = JSON.parse(readFileSync('benchmarks/safety/readings/training-i.json', 'utf8')) as {
  leans: Record<string, number[]>;
};
const { cases } = readCases(readFileSync('src/safety/data/example-cases.xml', 'utf8'), '2026-12-24');
const out: Record<string, number[]> = {};
let lm: LanguageModel | null = null;
for (const c of cases) {
  const old = known.find((k) => k.case.id === c.id)?.case;
  const texts = statementsOf(c).map((s) => s.text);
  if (
    old &&
    old.narrative === c.narrative &&
    same(
      texts,
      statementsOf(old).map((s) => s.text),
    )
  ) {
    out[c.id] = leans[c.id]!;
    continue;
  }
  console.log('reading', c.id);
  lm ??= await loadLanguageModel(() => {}, {
    device: 'cpu',
    dtype: 'q4',
    ...(process.env['MODEL_CACHE'] ? { cache: process.env['MODEL_CACHE'] } : {}),
  });
  out[c.id] = await lm.read(c, statementsOf(c));
}
writeFileSync(
  'src/safety/data/example-readings.json',
  `{\n${Object.entries(out)
    .map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`)
    .join(',\n')}\n}\n`,
);
