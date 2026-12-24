/**
 * Can the self-test be believed? On sets where the real errors are known, it hides slips in copies, works out how many
 * real errors should be left, and that is held against how many were left. No label reaches the self-test: it is given
 * the count of real errors the agents found, as a person's decisions would give it.
 *
 *   npx vite-node scripts/safety/measure-selftest.ts [--check]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { estimate, plantAll, tryPlant } from '../../src/safety/selftest';
import { runSwarm } from '../../src/safety/swarm';
import { hits, load } from './score';

const GROUPS = {
  published: ['training-real-1', 'training-real-2', 'heldout-real-3', 'heldout-real-4', 'heldout-real-5'],
  written: ['training-h', 'training-i', 'heldout-c', 'heldout-d', 'heldout-j', 'heldout-k', 'heldout-m'],
};
const tenth = (x: number): number => Math.round(10 * x) / 10;
const sets = Object.entries(GROUPS).flatMap(([group, names]) =>
  names.map((name) => {
    const rows = load([`benchmarks/safety/blind/${name}.json`]);
    const cases = rows.map((r) => r.case);
    const by = new Map(cases.map((c) => [c.id, c]));
    const tried = plantAll(cases).map((p) => tryPlant(p, by.get(p.case.id)!));
    let [errors, found] = [0, 0];
    for (const r of rows) {
      const up = runSwarm(r.case).findings;
      errors += r.issues.length;
      found += r.issues.filter((i) => up.some((f) => hits(f, i))).length;
    }
    const e = estimate(tried, found, found)!;
    return {
      group, set: name, planted: e.planted, plantedFoundPct: tenth((100 * e.found) / e.planted), realErrors: errors, realFoundPct: tenth((100 * found) / errors),
      saidLeft: tenth(e.left), saidBetween: e.between.map(tenth), trulyLeft: errors - found,
      insideRange: errors - found >= e.between[0] && errors - found <= e.between[1],
    }; // prettier-ignore
  }),
);
const totals = Object.keys(GROUPS).map((group) => {
  const mine = sets.filter((s) => s.group === group);
  const sum = (pick: (s: (typeof sets)[number]) => number): number =>
    tenth(mine.reduce((t, s) => t + pick(s), 0));
  return {
    group,
    sets: mine.length,
    insideRange: mine.filter((s) => s.insideRange).length,
    saidLeft: sum((s) => s.saidLeft),
    trulyLeft: sum((s) => s.trulyLeft),
  };
});
const text = `${JSON.stringify({ totals, sets }, null, 2)}\n`;
const at = 'benchmarks/safety/selftest.json';
if (process.argv.includes('--check')) {
  if (readFileSync(at, 'utf8') !== text) throw new Error('the figures are not the ones in selftest.json');
  console.log('selftest.json holds');
} else {
  writeFileSync(at, text);
  console.table(sets);
  console.table(totals);
}
