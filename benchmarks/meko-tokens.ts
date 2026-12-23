/**
 * npm run bench:meko — what reading only Meko's slice of the record costs and
 * what it risks, against stuffing the whole record into the judge's context.
 *
 * Runs the ContextCourt court (src/meko/court.ts) on the in-memory Meko
 * stand-in for both records (Northwind team decisions, and the dated maths and
 * physics record) across recallLimit values, and scales the Northwind record by
 * adding N synthetic decisions on unrelated subjects from a seeded generator.
 *
 * For each configuration it measures, per run:
 *   - tokens the judge read (plan + the decisions context_search returned, up
 *     to recallLimit) against tokens if the whole record were stuffed (plan +
 *     every decision), with the same chars/4 rule for both arms;
 *   - the reduction factor (stuffed / sent);
 *   - verdict agreement with the baseline: the same deterministic plan check
 *     run over the whole record in force;
 *   - contradictions missed: plans labelled CONTRADICTION that did not get STOP;
 *   - latency: the court's end-to-end time per plan, and the plan check alone
 *     over the judge's slice against over the whole record.
 *
 * Retrieval, the check and the token counts are deterministic (keyword overlap
 * with insertion-order ties; seeded synthetic record), so every run of a
 * configuration must produce the same verdicts, receipts and token counts. The
 * benchmark checks that, and repeats runs only to measure latency, which is
 * wall-clock noise.
 *
 * Writes benchmarks/MEKO_TOKEN_RESULTS.md. Exits non-zero if a labelled
 * contradiction is missed or a configuration is not deterministic.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { InMemoryMeko, terms } from '../src/meko/inMemory';
import {
  decisionEvidence,
  inForce,
  runMekoCourt,
  type DecisionOnRecord,
  type PlanSubmission,
} from '../src/meko/court';
import { buildPlanEvidence, checkPlan } from '../src/core/planCheck';
import { resetPropositionIds } from '../src/core/normalizer';
import { NORTHWIND_PLANS, NORTHWIND_RECORD } from './meko-set';
import { SCIENCE_PLANS, SCIENCE_RECORD } from './science-set';

export const NOW = new Date('2026-10-28T00:00:00Z');
const TENANT = 'contextcon';

export type RecordName = 'northwind' | 'science';

interface RecordSpec {
  decisions: DecisionOnRecord[];
  plans: PlanSubmission[];
  vocabulary?: 'science';
  /** The recallLimit the record's own run uses. */
  defaultRecallLimit: number;
}

export const RECORDS: Record<RecordName, RecordSpec> = {
  northwind: { decisions: NORTHWIND_RECORD, plans: NORTHWIND_PLANS, defaultRecallLimit: 8 },
  science: { decisions: SCIENCE_RECORD, plans: SCIENCE_PLANS, vocabulary: 'science', defaultRecallLimit: 12 },
};

// ---------------------------------------------------------------------------
// Synthetic, unrelated decisions
// ---------------------------------------------------------------------------

/** mulberry32: a small seeded PRNG, so the synthetic record is the same on every machine. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ADJECTIVES =
  'amber basalt cedar ember fjord garnet indigo juniper kelp lumen maple nimbus onyx prism quartz russet sierra tundra umber vesper willow xenon yarrow zephyr cobalt dune'.split(
    ' ',
  );
const NOUNS =
  'kiosk atlas beacon canvas dossier emblem gazette harvest lantern mosaic orchard pavilion quarry rotunda satchel trellis voyage workshop'.split(
    ' ',
  );
const TIERS = 'alpha bravo charlie echo foxtrot golf hotel kilo lima mike'.split(' ');
const ROLES =
  'facilities manager|data steward|travel desk|studio lead|events coordinator|archive keeper'.split('|');

/** Words the real records and plans use: a synthetic subject must share none of them. */
const RESERVED = new Set(
  [...NORTHWIND_RECORD, ...NORTHWIND_PLANS, ...SCIENCE_RECORD, ...SCIENCE_PLANS].flatMap((x) =>
    terms(x.text),
  ),
);
const clean = (words: string[]) => words.filter((w) => !RESERVED.has(w));

/**
 * `n` decisions on subjects no plan is about, in the same sentence forms as the
 * Northwind record (so they share its template words and compete for the
 * judge's recall slots), from a seeded generator. Same n and seed, same record.
 */
export function syntheticDecisions(n: number, seed = 20261028): DecisionOnRecord[] {
  const rand = prng(seed);
  const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const adjectives = clean(ADJECTIVES);
  const nouns = clean(NOUNS);
  const tiers = clean(TIERS);
  const roles = ROLES.filter((r) => terms(r).every((w) => !RESERVED.has(w)));
  const subjects: string[] = [];
  for (const a of adjectives) for (const b of nouns) for (const c of tiers) subjects.push(`${a} ${b} ${c}`);
  if (n > subjects.length) throw new Error(`at most ${subjects.length} synthetic decisions`);
  // Fisher-Yates with the seeded generator: n distinct subjects.
  for (let i = subjects.length - 1; i > 0; i--) {
    const k = Math.floor(rand() * (i + 1));
    [subjects[i], subjects[k]] = [subjects[k]!, subjects[i]!];
  }
  const out: DecisionOnRecord[] = [];
  for (let i = 0; i < n; i++) {
    const s = subjects[i]!;
    const amount = (1 + Math.floor(rand() * 80)) * 500;
    const templates = [
      `${s} must be additionally approved by the ${pick(roles)}.`,
      `The approval threshold for ${s} is $${amount.toLocaleString('en-US')}.`,
      `The ${s} service is owned by @${s.split(' ')[0]}${i}.`,
      `${s} are prohibited without a signed exception.`,
      `The ${s} change was approved by the CAB.`,
      `The ${s} ${1 + Math.floor(rand() * 9)}.${Math.floor(rand() * 10)} is ready for release.`,
    ];
    out.push({
      id: `SYN-${String(i + 1).padStart(4, '0')}`,
      text: pick(templates),
      source: rand() < 0.7 ? 'confluence' : 'jira',
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// One configuration
// ---------------------------------------------------------------------------

export interface BenchConfig {
  record: RecordName;
  recallLimit: number;
  /** Synthetic unrelated decisions added to the record (Northwind only in the default grid). */
  extra: number;
  /** Repeats: verdicts and tokens must not change; latency is the median across them. */
  runs: number;
  seed?: number;
}

export interface ConfigResult {
  record: RecordName;
  recallLimit: number;
  extra: number;
  decisionsOnRecord: number;
  plans: number;
  runs: number;
  /** Every run gave the same verdicts, receipts, decisions read and token counts. */
  deterministic: boolean;
  tokensSent: number;
  tokensStuffed: number;
  /** tokensStuffed / tokensSent. */
  reductionFactor: number;
  reductionPct: number;
  /** Plans whose verdict is the same as the whole-record baseline's. */
  agree: number;
  contradictions: number;
  /** Labelled CONTRADICTION, verdict not STOP. */
  missedContradictions: number;
  /** Labelled CONTRADICTION, verdict CLEAR: let through outright. */
  contradictionsCleared: number;
  /** Mean decisions the judge read per plan. */
  meanRead: number;
  /** Plans where Meko's slice disagreed with the baseline: planId, judge verdict, baseline verdict. */
  disagreements: Array<{ planId: string; planText: string; verdict: string; baseline: string }>;
  latency: {
    /** The court's end-to-end time per plan (in-memory Meko calls, both checks, the auditor), median and p95. */
    courtMedianMs: number;
    courtP95Ms: number;
    /** The plan check alone over the judge's slice, median per plan. */
    sliceCheckMedianMs: number;
    /** The plan check alone over the whole record, median per plan. */
    stuffedCheckMedianMs: number;
  };
}

const quantile = (xs: number[], q: number): number => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
};
const round = (n: number, d = 2): number => Number(n.toFixed(d));

async function timeCheck(
  planText: string,
  author: string,
  record: DecisionOnRecord[],
  vocabulary: 'science' | undefined,
): Promise<number> {
  const { evidence: plan } = await buildPlanEvidence(TENANT, author, planText, NOW.toISOString());
  const evidence = record.map((d) => decisionEvidence(d, TENANT));
  resetPropositionIds();
  const t0 = performance.now();
  checkPlan({ tenantId: TENANT, plan, record: evidence, now: NOW, ...(vocabulary ? { vocabulary } : {}) });
  return performance.now() - t0;
}

export async function runConfig(cfg: BenchConfig): Promise<ConfigResult> {
  const spec = RECORDS[cfg.record];
  const decisions = [...spec.decisions, ...syntheticDecisions(cfg.extra, cfg.seed)];
  const byId = new Map(decisions.map((d) => [d.id, d]));
  const inForceNow = decisions.filter((d) => inForce(d, NOW.toISOString()));
  const runs = Math.max(1, cfg.runs);

  const signatures = new Set<string>();
  const court: number[] = [];
  const slice: number[] = [];
  const stuffed: number[] = [];
  let first: Awaited<ReturnType<typeof runMekoCourt>> | null = null;

  for (let r = 0; r < runs; r++) {
    const run = await runMekoCourt({
      meko: new InMemoryMeko(),
      datapackName: `bench-${cfg.record}-${cfg.recallLimit}-${cfg.extra}`,
      decisions,
      plans: spec.plans,
      now: NOW,
      recallLimit: cfg.recallLimit,
      ...(spec.vocabulary ? { vocabulary: spec.vocabulary } : {}),
    });
    first ??= run;
    signatures.add(
      JSON.stringify(
        run.decisions.map((d) => [
          d.planId,
          d.verdict,
          d.baselineVerdict,
          d.receipt,
          d.tokensSent,
          d.tokensStuffed,
          d.retrieved.map((x) => x.decisionId),
        ]),
      ),
    );
    for (const d of run.decisions) {
      court.push(d.latencyMs);
      const read = d.retrieved
        .map((x) => byId.get(x.decisionId)!)
        .filter((x) => inForce(x, NOW.toISOString()));
      slice.push(await timeCheck(d.planText, d.author, read, spec.vocabulary));
      stuffed.push(await timeCheck(d.planText, d.author, inForceNow, spec.vocabulary));
    }
  }

  const ds = first!.decisions;
  const tokensSent = ds.reduce((n, d) => n + d.tokensSent, 0);
  const tokensStuffed = ds.reduce((n, d) => n + d.tokensStuffed, 0);
  const labelled = ds.filter((d) => d.expected === 'CONTRADICTION');
  return {
    record: cfg.record,
    recallLimit: cfg.recallLimit,
    extra: cfg.extra,
    decisionsOnRecord: decisions.length,
    plans: ds.length,
    runs,
    deterministic: signatures.size === 1,
    tokensSent,
    tokensStuffed,
    reductionFactor: tokensSent ? round(tokensStuffed / tokensSent) : 0,
    reductionPct: tokensStuffed ? round((1 - tokensSent / tokensStuffed) * 100, 1) : 0,
    agree: ds.filter((d) => d.verdict === d.baselineVerdict).length,
    contradictions: labelled.length,
    missedContradictions: labelled.filter((d) => d.verdict !== 'STOP').length,
    contradictionsCleared: labelled.filter((d) => d.verdict === 'CLEAR').length,
    meanRead: round(ds.reduce((n, d) => n + d.retrieved.length, 0) / (ds.length || 1)),
    disagreements: ds
      .filter((d) => d.verdict !== d.baselineVerdict)
      .map((d) => ({
        planId: d.planId,
        planText: d.planText,
        verdict: d.verdict,
        baseline: d.baselineVerdict,
      })),
    latency: {
      courtMedianMs: quantile(court, 0.5),
      courtP95Ms: quantile(court, 0.95),
      sliceCheckMedianMs: round(quantile(slice, 0.5), 3),
      stuffedCheckMedianMs: round(quantile(stuffed, 0.5), 3),
    },
  };
}

// ---------------------------------------------------------------------------
// The grid and the report
// ---------------------------------------------------------------------------

export interface BenchGrid {
  recallLimits: number[];
  /** Synthetic decisions added to the Northwind record. */
  extras: number[];
  runs: number;
  seed?: number;
}

export const DEFAULT_GRID: BenchGrid = {
  recallLimits: [2, 4, 8, 12, 16],
  extras: [0, 100, 500, 2000],
  runs: 10,
};

export interface BenchResult {
  grid: BenchGrid;
  /** Both records at their own size, every recallLimit. */
  base: ConfigResult[];
  /** Northwind plus synthetic decisions, every recallLimit and size (extra 0 included). */
  scale: ConfigResult[];
}

export async function runMekoTokenBench(
  grid: BenchGrid = DEFAULT_GRID,
  onConfig?: (r: ConfigResult) => void,
): Promise<BenchResult> {
  const base: ConfigResult[] = [];
  const scale: ConfigResult[] = [];
  const opts = { runs: grid.runs, ...(grid.seed !== undefined ? { seed: grid.seed } : {}) };
  for (const record of ['northwind', 'science'] as const)
    for (const recallLimit of grid.recallLimits) {
      const r = await runConfig({ record, recallLimit, extra: 0, ...opts });
      base.push(r);
      onConfig?.(r);
    }
  for (const extra of grid.extras)
    for (const recallLimit of grid.recallLimits) {
      const r =
        extra === 0
          ? base.find((b) => b.record === 'northwind' && b.recallLimit === recallLimit)!
          : await runConfig({ record: 'northwind', recallLimit, extra, ...opts });
      scale.push(r);
      if (extra !== 0) onConfig?.(r);
    }
  return { grid, base, scale };
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '-');
const ms = (n: number) => (n < 10 ? n.toFixed(2) : n.toFixed(0));

export function renderMekoTokenReport(result: BenchResult): string {
  const { grid, base, scale } = result;
  const all = [...base, ...scale.filter((s) => s.extra !== 0)];
  const out: string[] = [];
  out.push('# Meko court: tokens read against the whole record');
  out.push('');
  out.push(
    'Generated by `npm run bench:meko` (benchmarks/meko-tokens.ts) on the in-memory Meko stand-in. ' +
      'The judge reads only the decisions `context_search` returns, at most `recallLimit` of them; the baseline is ' +
      'the same deterministic plan check over the whole record stuffed into one context.',
  );
  out.push('');
  const defaults = base.filter((b) => b.recallLimit === RECORDS[b.record].defaultRecallLimit);
  out.push('## Headline');
  out.push('');
  for (const d of defaults)
    out.push(
      `- **${d.record}** (${d.decisionsOnRecord} decisions, ${d.plans} plans, default recallLimit ${d.recallLimit}): ` +
        `${d.tokensSent} tokens read against ${d.tokensStuffed} stuffed, ${d.reductionFactor}x fewer (${d.reductionPct}%); ` +
        `${d.agree}/${d.plans} verdicts agree with the baseline; ${d.missedContradictions}/${d.contradictions} contradictions missed.`,
    );
  const biggest = scale.filter((s) => s.extra === Math.max(...grid.extras));
  const atDefault = biggest.find((s) => s.recallLimit === RECORDS.northwind.defaultRecallLimit);
  if (atDefault)
    out.push(
      `- **northwind + ${atDefault.extra} unrelated decisions** (${atDefault.decisionsOnRecord} on record, recallLimit ${atDefault.recallLimit}): ` +
        `${atDefault.reductionFactor}x fewer tokens; ${atDefault.agree}/${atDefault.plans} agree; ` +
        `${atDefault.missedContradictions}/${atDefault.contradictions} contradictions missed.`,
    );
  out.push(
    `- Every configuration was run ${grid.runs} times; verdicts, receipts, decisions read and token counts were ` +
      (all.every((r) => r.deterministic)
        ? 'identical in every run (the pipeline is deterministic), so the repeats measure latency only.'
        : '**not** identical across runs in at least one configuration (see the tables).'),
  );
  out.push('');

  out.push('## Results by record and recallLimit');
  out.push('');
  out.push(
    '| Record | Decisions | recallLimit | Read/plan | Tokens read | Tokens stuffed | Reduction | Agree with baseline | Contradictions missed | Court ms/plan (median, p95) | Check ms: slice vs whole | Deterministic |',
  );
  out.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
  for (const r of base)
    out.push(
      `| ${r.record} | ${r.decisionsOnRecord} | ${r.recallLimit}${r.recallLimit === RECORDS[r.record].defaultRecallLimit ? ' (default)' : ''} | ${r.meanRead} | ${r.tokensSent} | ${r.tokensStuffed} | ` +
        `${r.reductionFactor}x (${r.reductionPct}%) | ${r.agree}/${r.plans} (${pct(r.agree, r.plans)}) | ${r.missedContradictions}/${r.contradictions} | ` +
        `${ms(r.latency.courtMedianMs)}, ${ms(r.latency.courtP95Ms)} | ${ms(r.latency.sliceCheckMedianMs)} vs ${ms(r.latency.stuffedCheckMedianMs)} | ${r.deterministic ? `yes (${r.runs} runs)` : 'NO'} |`,
    );
  out.push('');

  out.push('## Reduction factor against record size (Northwind + N unrelated decisions)');
  out.push('');
  out.push(
    'Each cell: reduction factor (tokens stuffed / tokens read), verdicts agreeing with the baseline, contradictions missed.',
  );
  out.push('');
  out.push(`| N added | Decisions | ${grid.recallLimits.map((l) => `recallLimit ${l}`).join(' | ')} |`);
  out.push(`| ---: | ---: | ${grid.recallLimits.map(() => '---').join(' | ')} |`);
  for (const extra of grid.extras) {
    const row = grid.recallLimits.map((l) => scale.find((s) => s.extra === extra && s.recallLimit === l)!);
    out.push(
      `| ${extra} | ${row[0]!.decisionsOnRecord} | ` +
        row
          .map((r) => `${r.reductionFactor}x; ${r.agree}/${r.plans} agree; ${r.missedContradictions} missed`)
          .join(' | ') +
        ' |',
    );
  }
  out.push('');
  out.push(
    'Latency at scale (court ms per plan, median; plan check alone over the slice vs the whole record):',
  );
  out.push('');
  out.push(`| N added | ${grid.recallLimits.map((l) => `recallLimit ${l}`).join(' | ')} |`);
  out.push(`| ---: | ${grid.recallLimits.map(() => '---').join(' | ')} |`);
  for (const extra of grid.extras) {
    const row = grid.recallLimits.map((l) => scale.find((s) => s.extra === extra && s.recallLimit === l)!);
    out.push(
      `| ${extra} | ` +
        row
          .map(
            (r) =>
              `${ms(r.latency.courtMedianMs)} ms; check ${ms(r.latency.sliceCheckMedianMs)} vs ${ms(r.latency.stuffedCheckMedianMs)}`,
          )
          .join(' | ') +
        ' |',
    );
  }
  out.push('');

  const off = all.filter((r) => r.disagreements.length);
  out.push('## Where the slice and the baseline disagree');
  out.push('');
  if (!off.length) out.push('Nowhere: every configuration agreed with the baseline on every plan.');
  else
    for (const r of off)
      out.push(
        `- ${r.record}, +${r.extra}, recallLimit ${r.recallLimit}: ` +
          r.disagreements
            .map((d) => `${d.planId} "${d.planText}" ruled ${d.verdict}, baseline ${d.baseline}`)
            .join('; '),
      );
  out.push('');

  out.push('## Methodology');
  out.push('');
  out.push(
    [
      "- **Arms.** Judge: the plan plus the decisions Meko's `context_search` returned, filtered to those in force on the run date (2026-10-28) and cut to `recallLimit`, in Meko's order. " +
        'Baseline: the plan plus every decision on record, the whole record stuffed into one context. Both arms run the same deterministic ContextCourt plan check; no model is involved in either verdict.',
      '- **Token estimate.** `ceil(chars / 4)` (`tokensOf` in src/meko/court.ts), the same rule for both arms, over the plan text and the decision texts each arm reads. ' +
        "Totals are summed over all plans of a run. The stuffed arm counts every decision on record, including decisions of the science record that are no longer in force, because stuffing does not filter; its verdict is computed over the decisions in force, as the judge's is.",
      '- **Reduction factor.** Tokens stuffed / tokens read, over the whole run.',
      '- **Quality.** Two measures: verdict agreement with the baseline (same verdict per plan), and contradictions missed (plans labelled CONTRADICTION whose verdict is not STOP; a stricter count than "cleared", which is CONTRADICTION ruled CLEAR). ' +
        'A token saving only counts when both hold: 100% agreement and zero missed contradictions.',
      '- **Records.** Northwind Payments (benchmarks/meko-set.ts, 31 decisions, 14 plans, 9 labelled CONTRADICTION) and the dated maths and physics record (benchmarks/science-set.ts, science vocabulary). ' +
        `Scale: Northwind plus N synthetic decisions (N in ${grid.extras.join(', ')}) from a seeded generator (mulberry32, seed ${grid.seed ?? 20261028}). ` +
        'They use the Northwind sentence forms, so they share its template words ("approval threshold", "owned by", "approved by the CAB") and compete for the judge\'s recall slots, but their subjects are built from words no real decision or plan uses, so they cannot change a correct verdict.',
      `- **Runs.** ${grid.runs} runs per configuration. The in-memory search ranks by keyword overlap and breaks ties by insertion order, the synthetic record is seeded, and the check is deterministic, so a configuration gives the same verdicts, receipts, decisions read and token counts every run; the benchmark checks this. ` +
        'Only latency varies between runs, and is reported as the median (and p95) per plan across all runs.',
      "- **Latency.** \"Court ms/plan\" is the court's own per-plan time (`latencyMs`): in-memory Meko calls, the judge's check, the baseline check the court also runs for comparison, and the auditor's writes. It is not network latency to Meko. " +
        '"Check ms" times the plan check alone, once over the judge\'s slice and once over the whole record in force, which is the part of the cost that grows with the record.',
      "- **Limits.** The in-memory stand-in's search is plain keyword overlap, not Meko's hybrid vector and keyword ranking. It is a floor for retrieval quality, not a measurement of Meko: live numbers (decisions returned, agreement, missed contradictions at small recallLimits) may differ. " +
        "Token counts are an estimate, not a tokenizer's count. Tokens here are what the judge reads; Meko's own `token_savings` figure is reported separately by the court run (docs/contextcon/AUDIT_REPORT.md) and is not used here.",
    ].join('\n'),
  );
  out.push('');
  return out.join('\n');
}

/**
 * Configurations that fail the run: any that was not deterministic, and any at
 * its record's default recallLimit that missed a contradiction or disagreed with
 * the baseline. A miss at a smaller recallLimit is a finding, reported in the
 * tables, not a failure.
 */
export function failures(result: BenchResult): ConfigResult[] {
  return [...result.base, ...result.scale].filter(
    (r) =>
      !r.deterministic ||
      (r.recallLimit === RECORDS[r.record].defaultRecallLimit &&
        (r.missedContradictions > 0 || r.agree !== r.plans)),
  );
}

async function main() {
  const runs = Number(process.env.BENCH_RUNS ?? DEFAULT_GRID.runs);
  const grid: BenchGrid = {
    ...DEFAULT_GRID,
    runs: Number.isFinite(runs) && runs > 0 ? runs : DEFAULT_GRID.runs,
  };
  console.warn(
    `Meko token benchmark: in-memory stand-in, recallLimit ${grid.recallLimits.join('/')}, +${grid.extras.join('/')} synthetic decisions, ${grid.runs} runs each.`,
  );
  const result = await runMekoTokenBench(grid, (r) =>
    console.warn(
      `${r.record.padEnd(9)} +${String(r.extra).padEnd(5)} recall ${String(r.recallLimit).padStart(2)}  ` +
        `${String(r.tokensSent).padStart(5)} / ${String(r.tokensStuffed).padStart(6)} tokens  ${String(r.reductionFactor).padStart(7)}x  ` +
        `agree ${r.agree}/${r.plans}  missed ${r.missedContradictions}/${r.contradictions}  ` +
        `court ${ms(r.latency.courtMedianMs)} ms  ${r.deterministic ? 'deterministic' : 'NOT DETERMINISTIC'}`,
    ),
  );
  const file = resolve(import.meta.dirname ?? '.', 'MEKO_TOKEN_RESULTS.md');
  writeFileSync(file, renderMekoTokenReport(result));
  console.warn(`Report: benchmarks/MEKO_TOKEN_RESULTS.md`);
  const bad = failures(result);
  if (bad.length) {
    console.error(
      `${bad.length} configuration(s) were not deterministic, or missed a contradiction at the default recallLimit.`,
    );
    process.exitCode = 1;
  }
}

// vite-node keeps the script out of process.argv, so the CLI runs unless a test runner imports this file.
if (!process.env.VITEST) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  });
}
