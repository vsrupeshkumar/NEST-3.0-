/**
 * ContextCourt on Meko: the ContextCon run.
 *
 *   npm run meko                       in-memory stand-in, no account needed
 *   MEKO_MCP_URL=https://mcp.mekodata.ai/mcp MEKO_TOKEN=... npm run meko
 *   MEKO_MCP_URL=http://127.0.0.1:7777/mcp MEKO_TOKEN=$(meko token) npm run meko
 *
 * Puts a record of team decisions into a Meko datapack, has several coding
 * agents submit plans, and has the judge and auditor agents check each plan
 * against the slice of the record Meko returns. Every decision is then replayed
 * from its trace, and the audit report is written from the trace data to
 * docs/contextcon/AUDIT_REPORT.md (and the raw run to run.json).
 *
 * Re-running against the same datapack is safe: the datapack is found by name,
 * the record is added only when its manifest is not on file, and every turn
 * carries a seed, so nothing is stored twice. Rulings from the earlier run are
 * recognized as repeats.
 *
 * Exits non-zero if a labelled contradiction is let through as CLEAR, or if a
 * decision does not replay to the same receipt.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mekoFromEnv } from '../src/meko/client';
import { InMemoryMeko } from '../src/meko/inMemory';
import { replayDecision, runMekoCourt } from '../src/meko/court';
import { auditDocket, docketTotals } from '../src/meko/docket';
import { renderAuditReport, totals, type Replay } from '../src/meko/report';
import { NORTHWIND_PLANS, NORTHWIND_RECORD } from '../benchmarks/meko-set';

const NOW = new Date('2026-10-28T00:00:00Z');
const ROOT = resolve(import.meta.dirname ?? '.', '..');

async function main() {
  const live = mekoFromEnv();
  const meko = live ?? new InMemoryMeko();
  const decisions = NORTHWIND_RECORD;
  const plans = NORTHWIND_PLANS;
  const datapackName = process.env.MEKO_DATAPACK?.trim() || 'contextcourt-decisions';

  console.log(`Meko: ${live ? live.endpoint : 'in-memory stand-in (set MEKO_MCP_URL for a live datapack)'}`);
  console.log(`Record: ${decisions.length} decisions. Plans: ${plans.length}.`);

  const run = await runMekoCourt({ meko, datapackName, decisions, plans, now: NOW });
  const replays: Replay[] = [];
  for (const d of run.decisions) {
    const r = await replayDecision(
      {
        planText: d.planText,
        author: d.author,
        receipt: d.receipt,
        decisionIds: d.retrieved.map((x) => x.decisionId),
      },
      decisions,
      NOW,
    );
    replays.push({ planId: d.planId, matches: r.matches, receipt: r.receipt });
  }

  const trace = docketTotals(await auditDocket(meko, run.datapackId));

  const outDir = resolve(ROOT, 'docs/contextcon');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'AUDIT_REPORT.md'), renderAuditReport(run, replays, new Date(), trace));
  writeFileSync(
    resolve(outDir, 'run.json'),
    JSON.stringify(
      {
        madeAt: new Date().toISOString(),
        vocabulary: 'team',
        run,
        record: decisions,
        replays,
        totals: totals(run),
        trace,
      },
      null,
      2,
    ) + '\n',
  );

  const t = totals(run);
  console.log(
    `Datapack ${run.datapackName} (${run.datapackCreated ? 'made by this run' : 'already there'}): ` +
      (run.recordAdded
        ? `${run.recordAdded} decisions put on record.`
        : 'the record was already on file; nothing added.'),
  );
  for (const d of run.decisions) {
    console.log(
      `${d.planId}  ${d.author.padEnd(11)} ${d.verdict.padEnd(9)} read ${String(d.tokensSent).padStart(4)} of ${d.tokensStuffed} tokens` +
        `  ${d.retrieved.length} decision(s)` +
        (d.repeatOf
          ? `  repeat of ${d.repeatOf}${d.repeatOfPlan ? ` (${d.repeatOfPlan})` : ' (earlier run)'}`
          : ''),
    );
  }
  if (t.ignored)
    console.warn(
      `Ignored ${t.ignored} memories tagged as the record or a ruling but written by another agent. See the report.`,
    );
  console.log(
    `\n${t.reductionPct}% fewer tokens; ${t.agreeWithBaseline}/${t.decisions} same verdict as the whole record; ` +
      `${t.contradictionsCleared} contradictions cleared; ${t.rulingsRemembered} rulings remembered (${t.promoted} collective); ` +
      `${t.repeatsRecognized} repeats recognized; ${replays.filter((r) => r.matches).length}/${replays.length} replayed.`,
  );
  console.log('Report: docs/contextcon/AUDIT_REPORT.md');

  if (t.contradictionsCleared > 0 || replays.some((r) => !r.matches)) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
