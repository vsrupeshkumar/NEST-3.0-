/**
 * ContextCourt on Meko: the maths and physics record.
 *
 *   npm run meko:science               in-memory stand-in, no account needed
 *   MEKO_MCP_URL=https://mcp.mekodata.ai/mcp MEKO_TOKEN=... npm run meko:science
 *
 * Puts a dated, cited record of accepted answers that changed over the years
 * (CODATA values of the Planck constant, the SI definitions, Pluto, Mersenne
 * primes, Fermat, the four colour theorem and more) into a Meko datapack, has
 * agents answer questions, and rules each answer against what was in force on
 * the run date. Each ruling carries its history: the verdict the same answer
 * would have got in every earlier era of the record.
 *
 * Writes docs/contextcon/SCIENCE_REPORT.md and science-run.json. Exits non-zero
 * if a labelled contradiction is let through as CLEAR, or a ruling does not
 * replay to the same receipt.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mekoFromEnv } from '../src/meko/client';
import { InMemoryMeko } from '../src/meko/inMemory';
import { replayDecision, runMekoCourt, type CourtDecision } from '../src/meko/court';
import { totals, type Replay } from '../src/meko/report';
import { SCIENCE_PLANS, SCIENCE_RECORD } from '../benchmarks/science-set';

const NOW = new Date('2026-10-28T00:00:00Z');
const ROOT = resolve(import.meta.dirname ?? '.', '..');
const VOCABULARY = 'science' as const;

const esc = (s: string) => s.replace(/\|/g, '\\|');

function renderScienceReport(decisions: CourtDecision[], replays: Replay[]): string {
  const byId = new Map(SCIENCE_RECORD.map((d) => [d.id, d]));
  const out: string[] = [];
  out.push('# Maths and physics: rulings with their history');
  out.push('');
  out.push(
    `Each agent answer is ruled against the record in force on ${NOW.toISOString().slice(0, 10)}. ` +
      'The history shows the verdict the same answer would have got in each earlier era, and which dated, cited decision decided it.',
  );
  out.push('');
  out.push('| Answer | Agent | Verdict | Expected | Replays |');
  out.push('| --- | --- | --- | --- | --- |');
  for (const d of decisions) {
    const r = replays.find((x) => x.planId === d.planId);
    out.push(
      `| ${esc(d.planText)} | ${d.author} | ${d.verdict} | ${d.expected ?? '-'} | ${r?.matches ? 'yes' : 'NO'} |`,
    );
  }
  for (const d of decisions) {
    out.push('');
    out.push(`## ${esc(d.planText)}`);
    out.push('');
    out.push(`${d.verdict}: ${d.summary} Receipt \`${d.receipt}\`.`);
    if (!d.history?.length) continue;
    out.push('');
    out.push('| From | Until | Verdict | On record |');
    out.push('| --- | --- | --- | --- |');
    for (const e of d.history) {
      const cites = e.decisionIds
        .map((id) => byId.get(id))
        .filter((x): x is NonNullable<typeof x> => !!x)
        .map((x) => `${esc(x.text)} (${esc(x.cite)})`)
        .join('; ');
      out.push(`| ${e.from ?? 'earliest'} | ${e.until ?? 'now'} | ${e.verdict} | ${cites || '-'} |`);
    }
  }
  out.push('');
  return out.join('\n');
}

async function main() {
  const live = mekoFromEnv();
  const meko = live ?? new InMemoryMeko();
  const datapackName = process.env.MEKO_DATAPACK?.trim() || 'contextcourt-science';
  console.log(`Meko: ${live ? live.endpoint : 'in-memory stand-in (set MEKO_MCP_URL for a live datapack)'}`);
  console.log(`Record: ${SCIENCE_RECORD.length} dated decisions. Answers: ${SCIENCE_PLANS.length}.`);

  const run = await runMekoCourt({
    meko,
    datapackName,
    decisions: SCIENCE_RECORD,
    plans: SCIENCE_PLANS,
    now: NOW,
    vocabulary: VOCABULARY,
    recallLimit: 12,
  });
  const replays: Replay[] = [];
  for (const d of run.decisions) {
    const r = await replayDecision(
      {
        planText: d.planText,
        author: d.author,
        receipt: d.receipt,
        decisionIds: d.retrieved.map((x) => x.decisionId),
      },
      SCIENCE_RECORD,
      NOW,
      { vocabulary: VOCABULARY },
    );
    replays.push({ planId: d.planId, matches: r.matches, receipt: r.receipt });
  }

  const outDir = resolve(ROOT, 'docs/contextcon');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'SCIENCE_REPORT.md'), renderScienceReport(run.decisions, replays));
  writeFileSync(
    resolve(outDir, 'science-run.json'),
    JSON.stringify(
      {
        madeAt: new Date().toISOString(),
        vocabulary: 'science',
        run,
        record: SCIENCE_RECORD,
        replays,
        totals: totals(run),
      },
      null,
      2,
    ) + '\n',
  );

  for (const d of run.decisions) {
    console.log(
      `${d.planId}  ${d.verdict.padEnd(9)} expected ${String(d.expected).padEnd(13)} eras ${d.history?.length ?? 0}  ${d.planText}`,
    );
  }
  const t = totals(run);
  console.log(
    `\n${t.contradictionsCleared} contradictions cleared; ${replays.filter((r) => r.matches).length}/${replays.length} replayed.`,
  );
  console.log('Report: docs/contextcon/SCIENCE_REPORT.md');
  if (t.contradictionsCleared > 0 || replays.some((r) => !r.matches)) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
