/**
 * Checks what the submission claims against the files it rests on, and against
 * the code in this checkout. Runs no benchmark; rules every case again.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { predict } from './predict';
import { contract, digest, EVALUATOR, variant } from './patch';
import { base, engineDigest, markdown, tabulate, type Benchmark } from './report';
import { problems, readRows } from './score';

const REPO = resolve(import.meta.dirname, '../..');
const DOCS = resolve(REPO, 'docs/contextcon');
const read = (p: string) => readFileSync(resolve(REPO, p), 'utf8');
const failures: string[] = [];
let checks = 0;
const check = (what: string, ok: boolean) => {
  checks++;
  if (!ok) failures.push(what);
};

for (const line of read('benchmarks/contextcon/fixtures/FROZEN.sha256').trim().split('\n')) {
  const [hash, path] = line.split(/\s+/) as [string, string];
  check(`${path} is the frozen file`, createHash('sha256').update(readFileSync(resolve(REPO, path))).digest('hex') === hash); // prettier-ignore
}

const b = JSON.parse(read('docs/contextcon/results/benchmark.json')) as Benchmark;
const rows = readRows(resolve(DOCS, 'results/rulings.jsonl'));
check('the results are for the engine in this checkout', b.engine === engineDigest());
for (const [name, set] of [
  ['original', base('original')],
  ['current', rows],
] as const) {
  const p = problems(set);
  check(`${name}: no missing, duplicate, unknown or invalid row (${JSON.stringify(p).slice(0, 200)})`, Object.values(p).every((v) => (Array.isArray(v) ? v.length === 0 : !v))); // prettier-ignore
}
const again = tabulate({
  original: base('original'),
  current: rows,
  firstTransfer: base('transfer-first-open'),
  firstConfirm: base('confirm-first-open'),
});
check('every table follows from the rows', JSON.stringify(again) === JSON.stringify(b.tables));
check('EVALUATION.md is what the results give', read('docs/contextcon/EVALUATION.md') === markdown(b));
const now = new Map((await predict(REPO, 'current')).map((r) => [`${r.dataset}/${r.id}`, r.verdict]));
const moved = rows.filter((r) => now.get(`${r.dataset}/${r.id}`) !== r.verdict);
check(`the engine still rules every case the same (${moved.length} differ)`, moved.length === 0);

interface Run {
  server: { kind: string };
  fixture: string;
  expected: { total: number; failed: unknown[] };
  patches: Array<{ name: string; evidence: { source: string; contract: string; evaluator: string } }>;
}
const run = JSON.parse(read('docs/contextcon/incident.json')) as Run;
check('the incident run is of the frozen incident', run.fixture === digest(resolve(REPO, 'benchmarks/contextcon/fixtures/incident.json'))); // prettier-ignore
check('every expected outcome held', run.expected.total > 0 && run.expected.failed.length === 0);
for (const p of run.patches)
  check(`the ${p.name} test result is for the code and contract on disk`, p.evidence.source === digest(variant(p.name)) && p.evidence.contract === digest(contract('v2')) && p.evidence.evaluator === digest(EVALUATOR)); // prettier-ignore

/** Pages that say where a run came from must not call the stand-in Meko. */
const standIn = /not Meko/.test(run.server.kind);
for (const page of ['README.md', 'docs/contextcon/SUBMISSION.md', 'docs/contextcon/INCIDENT.md'])
  if (existsSync(resolve(REPO, page)) && standIn)
    check(`${page} says the incident ran on a stand-in`, /stand-in/.test(read(page)));

console.log(`${checks - failures.length} of ${checks} checks passed.`);
for (const f of failures) console.log(`  FAILED: ${f}`);
process.exitCode = failures.length ? 1 : 0;
