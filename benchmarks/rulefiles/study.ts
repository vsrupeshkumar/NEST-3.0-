/**
 * How much of real AGENTS.md and CLAUDE.md files the reader can hold a team to.
 *
 *   npx vite-node benchmarks/rulefiles/study.ts <folder with tune.ndjson and held.ndjson>
 *
 * Counts only. No text of any file is written out: each belongs to its own
 * repository, under that repository's licence.
 */
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { rulesIn, settledBy } from '../../src/scan/ruleFile';

const folder = process.argv[2];
if (!folder) throw new Error('Name the folder that holds tune.ndjson and held.ndjson.');
const here = import.meta.dirname;

async function count(half: string) {
  const repos = new Set<string>();
  const withRule = new Set<string>();
  const kinds: Record<string, { rules: number; repos: Set<string> }> = {};
  const by = { files: 0, commits: 0, act: 0 };
  let files = 0;
  let rules = 0;
  const sentences = { read: 0, unread: 0 };
  for await (const line of createInterface({ input: createReadStream(`${folder}/${half}.ndjson`) })) {
    const f = JSON.parse(line) as { repo: string; path: string; text: string };
    files++;
    repos.add(f.repo);
    const { read, unread } = rulesIn(f.path, f.text);
    sentences.unread += unread.length;
    sentences.read += new Set(read.map((r) => r.where + r.text)).size;
    rules += read.length;
    for (const r of read) {
      withRule.add(f.repo);
      by[settledBy(r.rule)]++;
      const k = (kinds[r.rule.kind] ??= { rules: 0, repos: new Set() });
      k.rules++;
      k.repos.add(f.repo);
    }
  }
  return {
    files,
    repos: repos.size,
    reposWithARule: withRule.size,
    rules,
    settledBy: by,
    instructions: sentences,
    kinds: Object.fromEntries(
      Object.entries(kinds)
        .sort(([, a], [, b]) => b.repos.size - a.repos.size)
        .map(([k, v]) => [k, { rules: v.rules, repos: v.repos.size }]),
    ),
  };
}

const digest = createHash('sha256')
  .update(readFileSync(`${here}/../../src/scan/ruleFile.ts`))
  .digest('hex');
const [tune, held] = await Promise.all([count('tune'), count('held')]);
writeFileSync(`${here}/results.json`, `${JSON.stringify({ reader: digest, tune, held }, null, 2)}\n`);
console.log(JSON.stringify(held, null, 2));
