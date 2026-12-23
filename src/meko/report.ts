/**
 * The audit report, generated from the court's trace data alone: no field in
 * it is written by hand. It answers "why did the agent do that?" for every
 * decision in words a non-engineer can follow, and it carries the numbers a
 * judge checks: tokens sent against stuffing the whole record, and whether the
 * verdict changed when the judge read less.
 */
import type { PlanVerdict } from '../core/planCheck';
import type { Json } from './client';
import type { DocketTotals } from './docket';
import type { CourtDecision, CourtRun } from './court';

export interface Replay {
  planId: string;
  matches: boolean;
  receipt: string;
}

export interface RunTotals {
  decisions: number;
  verdicts: Record<PlanVerdict, number>;
  tokensSent: number;
  tokensStuffed: number;
  reductionPct: number;
  /** Decisions where reading Meko's slice gave the same verdict as reading everything. */
  agreeWithBaseline: number;
  /** Verdicts that match the reviewer's label: CONTRADICTION is STOP, CONSISTENT is CLEAR, INSUFFICIENT is UNCHECKED. */
  matchesLabel: number;
  labelled: number;
  /** Labelled contradictions the court let through as CLEAR: the error that ships a broken plan. */
  contradictionsCleared: number;
  rulingsRemembered: number;
  promoted: number;
  repeatsRecognized: number;
  /** Repeats of a ruling Meko already held before this run. */
  repeatsFromEarlierRuns: number;
  /** Memories tagged as the record or a ruling that another agent wrote, ignored by the judge. */
  ignored: number;
  artifacts: number;
  agents: string[];
  medianLatencyMs: number;
  /** Meko's own token_savings estimate, summed over the judge's searches; null when Meko gave none. */
  mekoTokensSaved: number | null;
  /** How many of the judge's searches Meko rated in each match-quality band. */
  matchQuality: Record<string, number>;
}

const EXPECTED: Record<NonNullable<CourtDecision['expected']>, PlanVerdict> = {
  CONTRADICTION: 'STOP',
  CONSISTENT: 'CLEAR',
  INSUFFICIENT: 'UNCHECKED',
};

/** Meko's estimate of tokens one search saved, from `token_savings`: a total, or one per source. */
export function mekoSaved(savings: Json | null): number | null {
  if (!savings) return null;
  if (typeof savings.tokens_saved === 'number') return savings.tokens_saved;
  let total: number | null = null;
  for (const v of Object.values(savings)) {
    const saved = v && typeof v === 'object' ? (v as Json).tokens_saved : undefined;
    if (typeof saved === 'number') total = (total ?? 0) + saved;
  }
  return total;
}

export function totals(run: CourtRun): RunTotals {
  const ds = run.decisions;
  const verdicts: Record<PlanVerdict, number> = { STOP: 0, REVIEW: 0, CLEAR: 0, UNCHECKED: 0 };
  for (const d of ds) verdicts[d.verdict]++;
  const tokensSent = ds.reduce((n, d) => n + d.tokensSent, 0);
  const tokensStuffed = ds.reduce((n, d) => n + d.tokensStuffed, 0);
  const lat = ds.map((d) => d.latencyMs).sort((a, b) => a - b);
  const agents = new Set<string>(['contextcourt-clerk', 'contextcourt-judge', 'contextcourt-auditor']);
  for (const d of ds) agents.add(d.author);
  const saved = ds.map((d) => mekoSaved(d.mekoTokenSavings)).filter((n): n is number => n !== null);
  const matchQuality: Record<string, number> = {};
  for (const d of ds)
    if (d.matchQuality) matchQuality[d.matchQuality] = (matchQuality[d.matchQuality] ?? 0) + 1;
  return {
    decisions: ds.length,
    verdicts,
    tokensSent,
    tokensStuffed,
    reductionPct: tokensStuffed ? Math.round((1 - tokensSent / tokensStuffed) * 1000) / 10 : 0,
    agreeWithBaseline: ds.filter((d) => d.verdict === d.baselineVerdict).length,
    matchesLabel: ds.filter((d) => d.expected && EXPECTED[d.expected] === d.verdict).length,
    labelled: ds.filter((d) => d.expected).length,
    contradictionsCleared: ds.filter((d) => d.expected === 'CONTRADICTION' && d.verdict === 'CLEAR').length,
    rulingsRemembered: ds.filter((d) => d.rulingMemoryId).length,
    promoted: ds.filter((d) => d.promoted).length,
    repeatsRecognized: ds.filter((d) => d.repeatOf).length,
    repeatsFromEarlierRuns: ds.filter((d) => d.repeatOf && !d.repeatOfPlan).length,
    ignored: ds.reduce((n, d) => n + d.ignored, 0),
    artifacts: ds.filter((d) => d.artifactHash).length,
    agents: [...agents],
    medianLatencyMs: lat.length ? lat[Math.floor(lat.length / 2)]! : 0,
    mekoTokensSaved: saved.length ? saved.reduce((a, b) => a + b, 0) : null,
    matchQuality,
  };
}

const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function explain(d: CourtDecision, replay: Replay | undefined): string {
  const lines: string[] = [];
  lines.push(`### ${d.planId}: ${d.verdict}${d.repeatOf ? ' (repeat)' : ''}`);
  lines.push('');
  lines.push(`**Plan** from \`${d.author}\`: "${d.planText}"`);
  lines.push('');
  lines.push(`**Why:** ${d.summary}`);
  lines.push('');
  d.steps.forEach((s, i) => lines.push(`${i + 1}. **${s.agent}** ${s.action}. ${s.detail}`));
  lines.push('');
  lines.push(
    `Receipt \`${d.receipt}\` · read ${d.tokensSent} tokens instead of ${d.tokensStuffed} · ` +
      `whole-record verdict: ${d.baselineVerdict}${d.baselineVerdict === d.verdict ? ' (same)' : ' (differs)'}` +
      (d.expected ? ` · labelled ${d.expected}` : '') +
      (replay ? ` · replay: ${replay.matches ? 'same receipt' : `DIFFERENT (${replay.receipt})`}` : ''),
  );
  lines.push('');
  lines.push(
    `Meko trace: judge conversation \`${d.conversations.judge}\`, auditor conversation \`${d.conversations.auditor}\`` +
      (d.rulingMemoryId
        ? `, ruling memory \`${d.rulingMemoryId}\`${d.promoted ? ' (collective)' : ''}`
        : '') +
      '.',
  );
  return lines.join('\n');
}

/** What the trace alone says the run cost, read back from Meko after it. */
function traceRows(t: DocketTotals): string[] {
  const rows = [
    `| Rulings with every handoff on file (agent, judge, auditor) | ${t.complete} / ${t.rulings} |`,
    `| Tokens spent on models | 0: no model is called |`,
  ];
  if (t.medianMs !== null)
    rows.push(
      `| Time from the plan's turn to the filed case, by Meko's clock | ${t.medianMs} ms median, ${t.slowestMs} ms slowest |`,
    );
  if (t.resumed) rows.push(`| Checks that died and were finished from the trace | ${t.resumed} |`);
  return rows;
}

export function renderAuditReport(
  run: CourtRun,
  replays: Replay[] = [],
  madeAt = new Date(),
  trace: DocketTotals | null = null,
): string {
  const t = totals(run);
  const byPlan = new Map(replays.map((r) => [r.planId, r]));
  const offline = run.endpoint === 'in-memory';
  const out: string[] = [];
  out.push('# ContextCourt on Meko: audit report');
  out.push('');
  out.push('<!-- Generated by `npm run meko`. Do not edit: re-run it. -->');
  out.push('');
  out.push(
    offline
      ? '> **Run against the in-memory stand-in, not Meko.** Retrieval here is keyword overlap, a floor for Meko’s hybrid search. Set `MEKO_MCP_URL` and `MEKO_TOKEN` and re-run for a live datapack.'
      : `> Run live against Meko at \`${run.endpoint}\`${/\/\/(127\.0\.0\.1|localhost)/.test(run.endpoint) ? ' (a local Meko server, which stores in SQLite, not YugabyteDB)' : ''}, datapack \`${run.datapackName}\` (\`${run.datapackId}\`). Run \`npm run meko:audit\` to rebuild every ruling from the datapack in a separate process, or open it in Meko to see each conversation's decision trace.`,
  );
  out.push('');
  out.push(
    `Made ${madeAt.toISOString().slice(0, 10)}, ruling on the record as of ${run.ranAt.slice(0, 10)}. ${run.decisionsOnRecord} decisions on record. ${t.decisions} plans checked by ${t.agents.length} agents: ${t.agents.map((a) => `\`${a}\``).join(', ')}.`,
  );
  out.push('');
  out.push(
    (run.datapackCreated
      ? `This run made the datapack \`${run.datapackName}\`. `
      : `The datapack \`${run.datapackName}\` already existed. `) +
      (run.recordAdded
        ? `The clerk put ${run.recordAdded} decisions on record as version ${run.recordVersion}, manifest \`${run.recordManifest.slice(0, 12)}\`.`
        : `The record was already on file (manifest \`${run.recordManifest.slice(0, 12)}\`), so the clerk added nothing.`),
  );
  out.push('');
  out.push('## Summary');
  out.push('');
  out.push('| Measure | Value |');
  out.push('| --- | --- |');
  out.push(
    `| Verdicts | STOP ${t.verdicts.STOP} · REVIEW ${t.verdicts.REVIEW} · CLEAR ${t.verdicts.CLEAR} · UNCHECKED ${t.verdicts.UNCHECKED} |`,
  );
  out.push(`| Tokens read by the judge (Meko slice) | ${t.tokensSent.toLocaleString('en-US')} |`);
  out.push(`| Tokens if the whole record is stuffed in | ${t.tokensStuffed.toLocaleString('en-US')} |`);
  out.push(`| Reduction | ${t.reductionPct}% |`);
  out.push(`| Same verdict as reading the whole record | ${t.agreeWithBaseline} / ${t.decisions} |`);
  out.push(`| Verdicts that match the reviewer's answer | ${t.matchesLabel} / ${t.labelled} |`);
  out.push(`| Labelled contradictions let through as CLEAR | ${t.contradictionsCleared} |`);
  out.push(
    `| Rulings saved as shared memory | ${t.rulingsRemembered} (${t.promoted} promoted to collective memory) |`,
  );
  out.push(
    `| Repeats recognized from an earlier ruling | ${t.repeatsRecognized}` +
      (t.repeatsFromEarlierRuns ? ` (${t.repeatsFromEarlierRuns} from an earlier run)` : '') +
      ' |',
  );
  out.push(`| Tagged memories from other agents, ignored | ${t.ignored} |`);
  out.push(`| Receipts stored as artifacts | ${t.artifacts} |`);
  if (!offline && t.mekoTokensSaved !== null)
    out.push(
      `| Meko's own \`token_savings\` estimate, summed over the judge's searches | ${t.mekoTokensSaved.toLocaleString('en-US')} tokens saved |`,
    );
  const bands = Object.entries(t.matchQuality);
  if (!offline && bands.length)
    out.push(
      `| Meko's match quality for the judge's searches | ${bands.map(([b, k]) => `${b} ${k}`).join(' · ')} |`,
    );
  if (replays.length)
    out.push(
      `| Decisions replayed from their trace to the same receipt | ${replays.filter((r) => r.matches).length} / ${replays.length} |`,
    );
  if (trace) out.push(...traceRows(trace));
  out.push('');
  out.push(
    'Tokens are estimated at 4 characters each, the same rule for both arms. The verdict is never taken from a retrieval score: Meko chooses what the judge reads, and the deterministic engine decides what it means.',
  );
  out.push('');
  out.push(
    'A verdict that does not match the reviewer\'s answer is a REVIEW: the court asks a person instead of guessing. Known causes in the Northwind run: two services with different owners ("checkout service", "ledger service") share the word "service", so the engine flags them as overlapping scopes for a person to dismiss; and a decision marked superseded is held for a person, since the conflict may be temporal.',
  );
  out.push('');
  out.push('## Every decision');
  out.push('');
  out.push('| Plan | Agent | Verdict | Whole record | Decisions read | Earlier rulings | Tokens | Receipt |');
  out.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const d of run.decisions) {
    out.push(
      `| ${d.planId} | \`${esc(d.author)}\` | ${d.verdict}${d.repeatOf ? ' (repeat)' : ''} | ${d.baselineVerdict} | ` +
        `${d.retrieved.map((r) => r.decisionId).join(', ') || 'none'} | ${d.priorRulings.map((r) => r.receipt).join(', ') || 'none'} | ` +
        `${d.tokensSent} / ${d.tokensStuffed} | \`${d.receipt}\` |`,
    );
  }
  out.push('');
  out.push('## Explain this decision');
  out.push('');
  out.push(
    'Each one reads top to bottom: what was asked, what the judge looked up in Meko, what the record says, and what was remembered for the next agent.',
  );
  out.push('');
  for (const d of run.decisions) {
    out.push(explain(d, byPlan.get(d.planId)));
    out.push('');
  }
  return out.join('\n').trimEnd() + '\n';
}
