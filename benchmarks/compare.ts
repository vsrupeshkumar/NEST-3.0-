/**
 * Head-to-head benchmark: ContextCourt vs approach-class baselines on the
 * same labeled data, for all three capabilities.
 *
 *   npm run bench:compare            (markdown tables)
 *   npm run bench:compare -- --json  (machine-readable)
 *   npm run bench:compare -- --quick (fewer experiment simulations)
 *
 * Every baseline is our implementation of a class of approach, not a
 * vendor's product. Synthetic data is labeled as synthetic.
 */
/* eslint-disable no-console -- CLI output is the purpose of this script */
import { readFileSync } from 'node:fs';
import type { Dataset } from './harness';
import { contradictionHeadToHead, HELDOUT_CONTINUITY } from './head-to-head';
import { DEFAULT_EXPERIMENT_BENCH, runExperimentBench } from './experiments-bench';
import { DEFAULT_CONTINUITY_BENCH, runContinuityBench } from './continuity-bench';

const args = process.argv.slice(2);
const json = args.includes('--json');
const quick = args.includes('--quick');

const load = (name: string) =>
  JSON.parse(readFileSync(new URL(name, import.meta.url).pathname, 'utf8')) as Dataset;

async function main() {
  const contradiction = contradictionHeadToHead(load('./dataset.json'), load('./unseen-probe.json'));
  const experiments = await runExperimentBench(
    quick ? { ...DEFAULT_EXPERIMENT_BENCH, sims: 300 } : DEFAULT_EXPERIMENT_BENCH,
  );
  const continuity = {
    dev: runContinuityBench(DEFAULT_CONTINUITY_BENCH),
    heldout: runContinuityBench(HELDOUT_CONTINUITY),
  };

  if (json) {
    console.log(
      JSON.stringify(
        { evaluatedAt: new Date().toISOString(), contradiction, experiments, continuity },
        null,
        2,
      ),
    );
    return;
  }
  const f = (x: number) => x.toFixed(3);
  console.log('## 1. Contradiction detection (260 labeled scenarios + 24-pair unseen probe)\n');
  console.log('| Method | Split | n | TP | FP | FN | Precision | Recall | F1 | FPR |');
  console.log('|---|---|---|---|---|---|---|---|---|---|');
  for (const r of contradiction) {
    for (const [k, c] of Object.entries(r.splits)) {
      console.log(
        `| ${r.method}${r.threshold !== null ? ` (τ=${r.threshold})` : ''} | ${k} | ${c.n} | ${c.tp} | ${c.fp} | ${c.fn} | ${f(c.precision)} | ${f(c.recall)} | ${f(c.f1)} | ${f(c.fpr)} |`,
      );
    }
  }
  const x = experiments;
  console.log(
    `\n## 2. Experiment readouts (${x.config.sims} simulations per scenario, equal budget ${x.config.looks} looks × ${x.config.batchPerArm}/arm, baseline ${x.config.baseline}, +${x.config.relativeLift * 100} % effect)\n`,
  );
  console.log(
    '| Policy | False winners (A/A) | Power, equal budget | Mean n/arm at stop | False winners, SRM bug | False winners, metric shopping | Power at its own plan (n/arm) |',
  );
  console.log('|---|---|---|---|---|---|---|');
  for (const [p, r] of Object.entries(x.results)) {
    const own = r.powerAtOwnPlan ? `${f(r.powerAtOwnPlan.power)} (${r.powerAtOwnPlan.exposuresPerArm})` : '—';
    console.log(
      `| ${p} | ${f(r.falseWinnerRate)} | ${f(r.power)} | ${r.meanExposuresPerArm} | ${f(r.srmFalseWinnerRate)} | ${f(r.metricShoppingFalseWinnerRate)} | ${own} |`,
    );
  }
  console.log(
    `\nPlanner: fixed-horizon needs ${x.fixedSamplePerArm}/arm; always-valid monitoring needs ${x.plannedSamplePerArm}/arm for the same power.`,
  );
  for (const [label, rep] of Object.entries(continuity)) {
    console.log(
      `\n## 3. Knowledge continuity — ${label} (${rep.config.orgs} synthetic orgs, ${rep.subjectsEvaluated} subjects, ${f(rep.trueAtRiskShare)} truly single-holder, echo rate ${rep.config.echoRate})\n`,
    );
    console.log(
      '| Method | At-risk precision | At-risk recall | At-risk F1 | Handover F1 | Truck-factor MAE |',
    );
    console.log('|---|---|---|---|---|---|');
    for (const [m, r] of Object.entries(rep.results)) {
      console.log(
        `| ${m} | ${f(r.atRisk.precision)} | ${f(r.atRisk.recall)} | ${f(r.atRisk.f1)} | ${f(r.handoverF1)} | ${r.truckFactorMAE.toFixed(2)} |`,
      );
    }
  }
}

void main();
