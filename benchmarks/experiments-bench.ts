/**
 * Experiment-readout benchmark: how often does each readout policy declare a
 * winner that is not there, and how fast does it find one that is?
 *
 * Simulated traffic (seeded, deterministic). The ContextCourt arm calls the
 * PRODUCTION readout (`readExperiment`) at every look — gates included — so
 * the number reported is the number the product would produce.
 *
 * Policies compared (approach classes, not vendor code):
 *  - naive-peeking   — a dashboard that shows a fixed-horizon p-value every
 *                      day and the team ships on the first p < α
 *  - fixed-horizon   — one test at the planned end (valid, no early stop)
 *  - bonferroni      — peeking with α / looks (valid, conservative)
 *  - contextcourt    — mSPRT always-valid p + SRM / spec / approval gates
 *
 * Scenarios: A/A (no effect), A/B (+10 % relative), an SRM bug that silently
 * drops non-converting treatment users, and metric shopping (5 metrics, pick
 * whichever is significant).
 */
import {
  approveLaunch,
  designExperiment,
  readExperiment,
  requestLaunch,
  type Experiment,
  type ExperimentContract,
} from '../src/core/experiments';
import { binomial, mulberry32, twoProportionZTest } from '../src/core/stats';

export interface ExperimentBenchConfig {
  sims: number;
  looks: number;
  batchPerArm: number;
  baseline: number;
  relativeLift: number;
  alpha: number;
  seed: number;
  srmLoss: number;
  metrics: number;
}

export const DEFAULT_EXPERIMENT_BENCH: ExperimentBenchConfig = {
  sims: 2000,
  looks: 20,
  batchPerArm: 1000,
  baseline: 0.1,
  relativeLift: 0.1,
  alpha: 0.05,
  seed: 20261203,
  srmLoss: 0.05,
  metrics: 5,
};

export type Policy = 'naive-peeking' | 'fixed-horizon' | 'bonferroni' | 'contextcourt';
export const POLICIES: Policy[] = ['naive-peeking', 'fixed-horizon', 'bonferroni', 'contextcourt'];

export interface PolicyResult {
  /** A/A: share of runs that declared any winner. */
  falseWinnerRate: number;
  /** A/B: share of runs that declared the true winner. */
  power: number;
  /** A/B: mean exposures per arm when the run stopped (decision or end). */
  meanExposuresPerArm: number;
  /** SRM bug, no true effect: share of runs that declared a winner. */
  srmFalseWinnerRate: number;
  /** No effect, `metrics` metrics, winner on whichever is significant. */
  metricShoppingFalseWinnerRate: number;
  /** Power when the policy gets the sample its own planner asks for (fixed-horizon and contextcourt only). */
  powerAtOwnPlan: { exposuresPerArm: number; power: number } | null;
}

export interface ExperimentBenchReport {
  config: ExperimentBenchConfig;
  fixedSamplePerArm: number;
  plannedSamplePerArm: number;
  results: Record<Policy, PolicyResult>;
}

interface Arms {
  a: { n: number; conversions: number };
  b: { n: number; conversions: number };
}

async function makeExperiment(cfg: ExperimentBenchConfig): Promise<Experiment> {
  const contract: ExperimentContract = {
    flagKey: 'bench-flag',
    subject: 'benchmark subject',
    hypothesis: 'Treatment raises the conversion rate.',
    primaryMetric: 'conversion',
    variants: [
      { key: 'A', description: 'control', allocation: 0.5 },
      { key: 'B', description: 'treatment', allocation: 0.5 },
    ],
    guardrails: [],
    alpha: cfg.alpha,
    power: 0.8,
    baselineRate: cfg.baseline,
    relativeMde: cfg.relativeLift,
  };
  const now = new Date('2026-12-03T00:00:00Z');
  const draft = await designExperiment({
    id: 'exp_bench',
    tenantId: 'bench',
    contract,
    author: 'author',
    now,
  });
  return approveLaunch(requestLaunch(draft), 'reviewer', now);
}

/** Run one simulated experiment under one policy. Returns decision and exposures. */
async function runOne(
  policy: Policy,
  e: Experiment,
  cfg: ExperimentBenchConfig,
  rates: { a: number; b: number },
  rand: () => number,
  srmLoss: number,
): Promise<{ winner: 'A' | 'B' | null; exposures: number }> {
  const arms: Arms = { a: { n: 0, conversions: 0 }, b: { n: 0, conversions: 0 } };
  for (let look = 1; look <= cfg.looks; look++) {
    arms.a.n += cfg.batchPerArm;
    arms.a.conversions += binomial(cfg.batchPerArm, rates.a, rand);
    // SRM bug: the lost treatment users are all non-converters.
    const bConv = binomial(cfg.batchPerArm, rates.b, rand);
    arms.b.n += Math.round(cfg.batchPerArm * (1 - srmLoss));
    arms.b.conversions += bConv;
    const last = look === cfg.looks;
    if (policy === 'contextcourt') {
      const r = await readExperiment(e, {
        primary: { arms: { A: { ...arms.a }, B: { ...arms.b } } },
        guardrails: {},
      });
      if (r.verdict === 'VERIFIED_WINNER') return { winner: r.winner as 'A' | 'B', exposures: arms.a.n };
      if (r.verdict.startsWith('INVALID')) return { winner: null, exposures: arms.a.n };
      continue;
    }
    const t = twoProportionZTest(arms.a, arms.b);
    const winner: 'A' | 'B' = t.z > 0 ? 'B' : 'A';
    if (policy === 'naive-peeking' && t.p < cfg.alpha) return { winner, exposures: arms.a.n };
    if (policy === 'bonferroni' && t.p < cfg.alpha / cfg.looks) return { winner, exposures: arms.a.n };
    if (policy === 'fixed-horizon' && last && t.p < cfg.alpha) return { winner, exposures: arms.a.n };
  }
  return { winner: null, exposures: arms.a.n };
}

/** Metric shopping: K independent null metrics; naive picks any significant one at the end. */
async function shopOne(
  policy: Policy,
  e: Experiment,
  cfg: ExperimentBenchConfig,
  rand: () => number,
): Promise<boolean> {
  if (policy === 'contextcourt') {
    // The contract fixes ONE primary metric; reporting another one fails the
    // spec_integrity gate, so only the primary metric can ever produce a winner.
    return (
      (await runOne('contextcourt', e, cfg, { a: cfg.baseline, b: cfg.baseline }, rand, 0)).winner !== null
    );
  }
  let any = false;
  for (let m = 0; m < cfg.metrics; m++) {
    const r = await runOne(policy, e, cfg, { a: cfg.baseline, b: cfg.baseline }, rand, 0);
    if (r.winner) any = true;
  }
  return any;
}

export async function runExperimentBench(
  cfg: ExperimentBenchConfig = DEFAULT_EXPERIMENT_BENCH,
): Promise<ExperimentBenchReport> {
  const e = await makeExperiment(cfg);
  const results = {} as Record<Policy, PolicyResult>;
  for (const policy of POLICIES) {
    // Same seeds for every policy: they see identical traffic.
    let fw = 0;
    let pw = 0;
    let exp = 0;
    let srm = 0;
    let shop = 0;
    for (let s = 0; s < cfg.sims; s++) {
      const seed = cfg.seed + s * 7919;
      const aa = await runOne(policy, e, cfg, { a: cfg.baseline, b: cfg.baseline }, mulberry32(seed), 0);
      if (aa.winner) fw += 1;
      const ab = await runOne(
        policy,
        e,
        cfg,
        { a: cfg.baseline, b: cfg.baseline * (1 + cfg.relativeLift) },
        mulberry32(seed + 1),
        0,
      );
      if (ab.winner === 'B') pw += 1;
      exp += ab.exposures;
      const sb = await runOne(
        policy,
        e,
        cfg,
        { a: cfg.baseline, b: cfg.baseline },
        mulberry32(seed + 2),
        cfg.srmLoss,
      );
      if (sb.winner) srm += 1;
      if (await shopOne(policy, e, cfg, mulberry32(seed + 3))) shop += 1;
    }
    let powerAtOwnPlan: PolicyResult['powerAtOwnPlan'] = null;
    if (policy === 'fixed-horizon' || policy === 'contextcourt') {
      const plan = policy === 'fixed-horizon' ? e.fixedSamplePerArm : e.plannedSamplePerArm;
      const own = { ...cfg, looks: Math.ceil(plan / cfg.batchPerArm) };
      let hits = 0;
      for (let s = 0; s < cfg.sims; s++) {
        const seed = cfg.seed + s * 7919;
        const r = await runOne(
          policy,
          e,
          own,
          { a: cfg.baseline, b: cfg.baseline * (1 + cfg.relativeLift) },
          mulberry32(seed + 1),
          0,
        );
        if (r.winner === 'B') hits += 1;
      }
      powerAtOwnPlan = { exposuresPerArm: own.looks * cfg.batchPerArm, power: hits / cfg.sims };
    }
    results[policy] = {
      falseWinnerRate: fw / cfg.sims,
      power: pw / cfg.sims,
      meanExposuresPerArm: Math.round(exp / cfg.sims),
      srmFalseWinnerRate: srm / cfg.sims,
      metricShoppingFalseWinnerRate: shop / cfg.sims,
      powerAtOwnPlan,
    };
  }
  return {
    config: cfg,
    fixedSamplePerArm: e.fixedSamplePerArm,
    plannedSamplePerArm: e.plannedSamplePerArm,
    results,
  };
}
