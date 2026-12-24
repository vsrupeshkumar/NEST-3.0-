/**
 * Let the large reader read sets of cases for the measurement. It sees the case and never the label.
 *
 *   npx vite-node scripts/safety/read-large.ts heldout-real-5
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { markOf, readAnswers, signalsFrom, type Answers } from '../../src/safety/answers';
import { questionsFor } from '../../src/safety/cross';
import type { SafetyCase } from '../../src/safety/types';
import { LARGE, loadLargeReader } from './large-reader';

const DIR = 'benchmarks/safety/readings/large';
mkdirSync(DIR, { recursive: true });
let reader: Awaited<ReturnType<typeof loadLargeReader>> | null = null;
for (const set of process.argv.slice(2)) {
  const to = `${DIR}/${set}.json`;
  const answers: Answers = (existsSync(to) && readAnswers(readFileSync(to, 'utf8'))) || {
    reader: 'large',
    model: `${LARGE.id}@${LARGE.revision}/${LARGE.build}`,
    cases: {},
  };
  const rows = JSON.parse(readFileSync(`benchmarks/safety/blind/${set}.json`, 'utf8')) as Array<{
    case: SafetyCase;
  }>;
  for (const { case: c } of rows) {
    if (signalsFrom(c, answers)) continue;
    // What was said before about the same words still counts.
    const old = answers.cases[c.id]?.of === markOf(c.narrative) ? answers.cases[c.id]!.said : {};
    const all = [...new Set(questionsFor(c).map((s) => s.text))];
    const texts = all.filter((t) => !(t in old));
    reader ??= await loadLargeReader(Number(process.env['THREADS'] ?? 4));
    const leans = await reader.read(c.narrative, texts);
    const said = { ...old, ...Object.fromEntries(texts.map((t, i) => [t, leans[i]!])) };
    answers.cases[c.id] = {
      of: markOf(c.narrative),
      said: Object.fromEntries(all.map((t) => [t, said[t]!])),
    };
    writeFileSync(to, `${JSON.stringify(answers, null, 1)}\n`);
    console.log(set, c.id);
  }
}
