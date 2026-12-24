/** Tuning view: what the swarm gets wrong on the sets it may learn from. Never run on a held-out set. */
import { runSwarm } from '../../src/safety/swarm';
import { hits, load, score } from './score';

const paths = process.argv.slice(2).filter((a) => a.endsWith('.json'));
if (paths.some((p) => p.includes('heldout'))) throw new Error('the held-out sets are not for looking at');
const quiet = process.argv.includes('--quiet');
const rows = load(paths);
if (!quiet)
  for (const r of rows) {
    const { findings } = runSwarm(r.case);
    const missed = r.issues.filter((i) => !findings.some((f) => hits(f, i)));
    const extra = findings.filter((f) => !r.issues.some((i) => hits(f, i)));
    if (!missed.length && !extra.length) continue;
    console.log(`\n${r.case.id}${r.trap ? ` [trap: ${r.trap}]` : ''}`);
    for (const m of missed) console.log(`  MISSED ${m.kind} ${m.field}: ${m.quote}`);
    for (const f of extra)
      console.log(
        `  EXTRA ${f.agent}/${f.kind} ${f.chance.toFixed(2)} ${f.claim} <<${f.quote?.slice(0, 170)}>>`,
      );
  }
const s = score(rows, (r) => runSwarm(r.case).findings);
console.log(s);
