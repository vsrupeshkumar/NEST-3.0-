/**
 * Let the language reader read sets of cases, and keep what it said: one number to a statement. It takes some twenty
 * seconds a case on a laptop without a graphics card, so the answers are kept in benchmarks/safety/readings and the
 * measurement uses those. It sees the case and never the label. A set that is half read is picked up where it stopped.
 *
 *   npx vite-node scripts/safety/read-cases.ts training-real-1 heldout-real-3
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { loadLanguageModel, MODEL } from '../../src/safety/language-model';
import { statementsOf } from '../../src/safety/statements';
import type { SafetyCase } from '../../src/safety/types';

const sets = process.argv.slice(2);
const lm = await loadLanguageModel(() => {}, {
  device: 'cpu',
  dtype: 'q4',
  threads: Number(process.env['THREADS'] ?? 4),
  ...(process.env['MODEL_CACHE'] ? { cache: process.env['MODEL_CACHE'] } : {}),
});
for (const set of sets) {
  const from = `benchmarks/safety/blind/${set}.json`;
  const to = `benchmarks/safety/readings/${set}.json`;
  const text = readFileSync(from, 'utf8');
  const of = createHash('sha256').update(text).digest('hex');
  const kept = existsSync(to)
    ? (JSON.parse(readFileSync(to, 'utf8')) as { of: string; leans: Record<string, number[]> })
    : null;
  const leans = kept?.of === of ? kept.leans : {};
  for (const { case: c } of JSON.parse(text) as Array<{ case: SafetyCase }>) {
    if (leans[c.id]) continue;
    leans[c.id] = await lm.read(c, statementsOf(c));
    const lines = Object.entries(leans).map(([id, x]) => `    ${JSON.stringify(id)}: ${JSON.stringify(x)}`);
    writeFileSync(
      to,
      `{\n  "model": ${JSON.stringify(`${MODEL.id}@${MODEL.revision}`)},\n  "of": "${of}",\n  "leans": {\n${lines.join(',\n')}\n  }\n}\n`,
    );
    console.log(set, c.id);
  }
}
