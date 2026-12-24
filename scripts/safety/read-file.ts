/**
 * Let the large language reader read a file of cases, and keep its answers for the page.
 *
 *   npm run read:cases -- my-export.xml answers.json
 *
 * Then open the export on the page and choose answers.json as well. It takes 15 to 30 seconds a case on four cores, and
 * picks up where it stopped. The cases stay on this computer.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { markOf, readAnswers, signalsFrom, type Answers } from '../../src/safety/answers';
import { questionsFor } from '../../src/safety/cross';
import { readCases } from '../../src/safety/e2b';
import { LARGE, loadLargeReader } from './large-reader';

const [from, to = 'answers.json'] = process.argv.slice(2);
if (!from) throw new Error('Name the file: npm run read:cases -- my-export.xml answers.json');
const { cases, problems } = readCases(readFileSync(from, 'utf8'), new Date().toISOString().slice(0, 10));
for (const p of problems) console.log(p);
const old = existsSync(to) ? readAnswers(readFileSync(to, 'utf8')) : null;
if (existsSync(to) && !old)
  throw new Error(`${to} is there already and holds something else, so it was left alone.`);
const answers: Answers = old ?? { reader: 'large', model: `${LARGE.id}@${LARGE.revision}`, cases: {} };
const todo = cases.filter((c) => !signalsFrom(c, answers));
const reader = todo.length ? await loadLargeReader(Number(process.env['THREADS'] ?? 4)) : null;
for (const [i, c] of todo.entries()) {
  const texts = [...new Set(questionsFor(c).map((s) => s.text))];
  const leans = await reader!.read(c.narrative, texts);
  answers.cases[c.id] = {
    of: markOf(c.narrative),
    said: Object.fromEntries(texts.map((t, k) => [t, leans[k]!])),
  };
  writeFileSync(to, `${JSON.stringify(answers, null, 1)}\n`);
  console.log(`${i + 1} of ${todo.length}: ${c.id}`);
}
console.log(`${cases.length} cases read. The answers are in ${to}.`);
