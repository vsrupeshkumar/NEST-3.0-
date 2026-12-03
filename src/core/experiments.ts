/**
 * Decision Experiments — an A/B test held to the same standard as a verdict.
 *
 * ContextCourt's invariant, applied to experiments: NO VALID EVIDENCE → NO
 * WINNER. A readout passes through gates that can only DOWNGRADE it:
 *
 *   data_available → launch_approved → spec_integrity → sample_ratio →
 *   guardrails → significance (always-valid) → VERIFIED_WINNER
 *
 *  - launch_approved: the experiment ran only after a second person approved
 *    the exact spec (digest-bound, author ≠ approver — core/approval.ts).
 *  - spec_integrity: the primary metric, variants, allocation and α at
 *    readout hash to the approved digest. Switching the metric after launch
 *    (HARKing / metric shopping) invalidates the result instead of "winning".
 *  - sample_ratio: a sample-ratio mismatch means the assignment is broken;
 *    no lift computed on broken assignment is trusted.
 *  - significance: the mSPRT always-valid p-value, so the team may look at
 *    the readout every day without inflating false winners (core/stats.ts).
 *
 * A verified winner becomes a DECISION — text the contradiction engine can
 * read ("The winning variant for X is B") — so later work that ships the
 * losing variant is caught as drift by the existing detectors.
 */
import { bindApproval, SelfApprovalError } from './approval';
import { digestPayload } from './digest';
import {
  msprt,
  msprtInterval,
  sampleRatioMismatch,
  sampleSizePerArm,
  sequentialSampleSizePerArm,
  twoProportionZTest,
  wilsonInterval,
  type ArmCounts,
} from './stats';
import type { ApprovalBinding } from './types';

export type ExperimentState =
  'DRAFT' | 'PENDING_LAUNCH_APPROVAL' | 'RUNNING' | 'STOPPED' | 'DECIDED' | 'REJECTED' | 'CANCELLED';

export interface VariantSpec {
  key: string;
  description: string;
  /** Share of traffic, 0..1; all variants sum to 1. */
  allocation: number;
}

export interface GuardrailSpec {
  /** e.g. "refund rate", "checkout errors". */
  name: string;
  /** Which direction is harm. */
  harm: 'increase' | 'decrease';
}

/** The part of an experiment a second person approves. Its digest is the contract. */
export interface ExperimentContract {
  flagKey: string;
  subject: string;
  hypothesis: string;
  primaryMetric: string;
  variants: VariantSpec[];
  guardrails: GuardrailSpec[];
  alpha: number;
  power: number;
  baselineRate: number;
  relativeMde: number;
}

export interface Experiment {
  id: string;
  tenantId: string;
  contract: ExperimentContract;
  contractDigest: string;
  /** What a single fixed-horizon look would need (for reference). */
  fixedSamplePerArm: number;
  /** What always-valid monitoring needs for the same power; progress is measured against this. */
  plannedSamplePerArm: number;
  /** Mixing variance τ² for the mSPRT, fixed at design time. */
  tau2: number;
  linkedIssueKey: string | null;
  author: string;
  createdAt: string;
  state: ExperimentState;
  launchBinding: ApprovalBinding | null;
  launchedAt: string | null;
  stoppedAt: string | null;
  decision: ExperimentDecision | null;
  /** Sealed flag-provider plan from the launch approval, and whether it was applied. */
  flag?: {
    provider: 'flagsmith' | 'in-app';
    planDigest: string;
    applied: boolean;
    appliedAt: string | null;
    detail: string;
  } | null;
}

export interface ExperimentDecision {
  winner: string;
  decidedBy: string;
  decidedAt: string;
  /** The decision sentence recorded in Jira / Confluence. */
  statement: string;
  readoutDigest: string;
}

export interface MetricObservation {
  /** Per variant key. */
  arms: Record<string, ArmCounts>;
}

export interface Observations {
  primary: MetricObservation;
  guardrails: Record<string, MetricObservation>;
  /** The contract as it stands at readout time (digest compared to the approved one). */
  contractAtReadout?: ExperimentContract;
}

export type ExperimentVerdict =
  | 'VERIFIED_WINNER'
  | 'KEEP_RUNNING'
  | 'NO_DETECTABLE_DIFFERENCE'
  | 'GUARDRAIL_BREACH'
  | 'INVALID_SAMPLE_RATIO'
  | 'INVALID_SPEC_CHANGED'
  | 'NOT_APPROVED'
  | 'INSUFFICIENT_DATA';

export interface GateResult {
  gate:
    'data_available' | 'launch_approved' | 'spec_integrity' | 'sample_ratio' | 'guardrails' | 'significance';
  passed: boolean;
  detail: string;
}

export interface ArmReadout {
  key: string;
  n: number;
  conversions: number;
  rate: number;
  interval: { lo: number; hi: number };
}

export interface ExperimentReadout {
  experimentId: string;
  verdict: ExperimentVerdict;
  /** Variant the evidence supports, only when verdict = VERIFIED_WINNER. */
  winner: string | null;
  gates: GateResult[];
  arms: ArmReadout[];
  /** Absolute and relative lift of treatment (2nd variant) over control (1st). */
  lift: { absolute: number; relative: number; interval: { lo: number; hi: number } } | null;
  alwaysValidP: number;
  /** For comparison only: what a naive fixed-horizon dashboard would show today. */
  naiveFixedHorizonP: number;
  progress: number;
  explanation: string;
}

/** Minimum exposures per arm before any statistic is reported. */
export const MIN_SAMPLES_PER_ARM = 100;
/** SRM threshold (Fabijan et al. 2019). */
export const SRM_P_THRESHOLD = 0.001;

export class ExperimentStateError extends Error {
  constructor(from: ExperimentState, action: string) {
    super(`cannot ${action} an experiment in state ${from}`);
    this.name = 'ExperimentStateError';
  }
}

export function validateContract(c: ExperimentContract): string[] {
  const errors: string[] = [];
  if (!/^[a-z0-9][a-z0-9_-]{1,63}$/.test(c.flagKey))
    errors.push('flagKey must be lower-case letters, digits, _ or -');
  if (c.subject.trim().length < 3) errors.push('subject is required');
  if (c.hypothesis.trim().length < 10) errors.push('hypothesis must state the expected change');
  if (c.primaryMetric.trim().length < 2) errors.push('primary metric is required');
  if (c.variants.length !== 2) errors.push('exactly two variants (control, treatment) are supported');
  const keys = new Set(c.variants.map((v) => v.key));
  if (keys.size !== c.variants.length) errors.push('variant keys must be unique');
  const sum = c.variants.reduce((s, v) => s + v.allocation, 0);
  if (Math.abs(sum - 1) > 1e-9) errors.push('allocations must sum to 1');
  if (c.variants.some((v) => v.allocation <= 0)) errors.push('every variant needs traffic');
  if (!(c.alpha > 0 && c.alpha <= 0.2)) errors.push('alpha must be in (0, 0.2]');
  if (!(c.power >= 0.5 && c.power < 1)) errors.push('power must be in [0.5, 1)');
  if (!(c.baselineRate > 0 && c.baselineRate < 1)) errors.push('baseline rate must be in (0, 1)');
  if (!(c.relativeMde > 0 && c.relativeMde <= 5)) errors.push('minimum detectable effect must be in (0, 5]');
  return errors;
}

/** Design an experiment: validate, size it, fix τ², and digest the contract. */
export async function designExperiment(args: {
  id: string;
  tenantId: string;
  contract: ExperimentContract;
  author: string;
  linkedIssueKey?: string | null;
  now: Date;
}): Promise<Experiment> {
  const errors = validateContract(args.contract);
  if (errors.length > 0) throw new Error(`invalid experiment: ${errors.join('; ')}`);
  const c = args.contract;
  const sizing = { baselineRate: c.baselineRate, relativeMde: c.relativeMde, alpha: c.alpha, power: c.power };
  const fixedSamplePerArm = sampleSizePerArm(sizing);
  const plannedSamplePerArm = sequentialSampleSizePerArm(sizing);
  // τ = the absolute effect the team says it cares about (a standard choice).
  const tau = c.baselineRate * c.relativeMde;
  return {
    id: args.id,
    tenantId: args.tenantId,
    contract: c,
    contractDigest: await digestPayload(c),
    fixedSamplePerArm,
    plannedSamplePerArm,
    tau2: tau * tau,
    linkedIssueKey: args.linkedIssueKey ?? null,
    author: args.author,
    createdAt: args.now.toISOString(),
    state: 'DRAFT',
    launchBinding: null,
    launchedAt: null,
    stoppedAt: null,
    decision: null,
  };
}

export function requestLaunch(e: Experiment): Experiment {
  if (e.state !== 'DRAFT') throw new ExperimentStateError(e.state, 'request launch for');
  return { ...e, state: 'PENDING_LAUNCH_APPROVAL' };
}

/**
 * A second person approves the exact contract. The binding names the flag and
 * the contract digest, so the launch cannot be replayed onto another spec.
 */
export function approveLaunch(e: Experiment, approverId: string, now: Date): Experiment {
  if (e.state !== 'PENDING_LAUNCH_APPROVAL') throw new ExperimentStateError(e.state, 'approve');
  if (approverId === e.author) throw new SelfApprovalError(approverId);
  const binding = bindApproval({
    approverUserId: approverId,
    tenantId: e.tenantId,
    target: e.contract.flagKey,
    operation: 'launch_experiment',
    payloadDigest: e.contractDigest,
    now,
    proposalActor: e.author,
    // A launch approval is spent at launch; it does not need to outlive a day.
    validityMs: 24 * 60 * 60 * 1000,
  });
  return { ...e, state: 'RUNNING', launchBinding: binding, launchedAt: now.toISOString() };
}

export function rejectLaunch(e: Experiment, reviewerId: string): Experiment {
  if (e.state !== 'PENDING_LAUNCH_APPROVAL') throw new ExperimentStateError(e.state, 'reject');
  if (reviewerId === e.author) throw new SelfApprovalError(reviewerId);
  return { ...e, state: 'REJECTED' };
}

export function stopExperiment(e: Experiment, now: Date): Experiment {
  if (e.state !== 'RUNNING') throw new ExperimentStateError(e.state, 'stop');
  return { ...e, state: 'STOPPED', stoppedAt: now.toISOString() };
}

function armOrDefault(obs: MetricObservation, key: string): ArmCounts {
  return obs.arms[key] ?? { n: 0, conversions: 0 };
}

/** Evaluate an experiment's evidence. Gates can only downgrade the verdict. */
export async function readExperiment(e: Experiment, obs: Observations): Promise<ExperimentReadout> {
  const [control, treatment] = e.contract.variants as [VariantSpec, VariantSpec];
  const a = armOrDefault(obs.primary, control.key);
  const b = armOrDefault(obs.primary, treatment.key);
  const arms: ArmReadout[] = [control, treatment].map((v) => {
    const c = armOrDefault(obs.primary, v.key);
    return {
      key: v.key,
      n: c.n,
      conversions: c.conversions,
      rate: c.n > 0 ? c.conversions / c.n : 0,
      interval: wilsonInterval(c.conversions, c.n),
    };
  });
  const progress = Math.min(1, Math.min(a.n, b.n) / e.plannedSamplePerArm);
  const gates: GateResult[] = [];
  const naive = twoProportionZTest(a, b);
  const seq = msprt(a, b, e.tau2);

  const finish = (verdict: ExperimentVerdict, explanation: string): ExperimentReadout => {
    const showLift = a.n >= MIN_SAMPLES_PER_ARM && b.n >= MIN_SAMPLES_PER_ARM;
    const iv = msprtInterval(seq.theta, seq.variance, e.tau2, e.contract.alpha);
    const base = a.n > 0 ? a.conversions / a.n : 0;
    return {
      experimentId: e.id,
      verdict,
      winner: verdict === 'VERIFIED_WINNER' ? (seq.theta > 0 ? treatment.key : control.key) : null,
      gates,
      arms,
      lift: showLift
        ? {
            absolute: seq.theta,
            relative: base > 0 ? seq.theta / base : 0,
            interval: iv,
          }
        : null,
      alwaysValidP: seq.pValue,
      naiveFixedHorizonP: naive.p,
      progress,
      explanation,
    };
  };

  // 1. data_available
  const enough = a.n >= MIN_SAMPLES_PER_ARM && b.n >= MIN_SAMPLES_PER_ARM;
  gates.push({
    gate: 'data_available',
    passed: enough,
    detail: `${a.n} / ${b.n} exposures (minimum ${MIN_SAMPLES_PER_ARM} per arm)`,
  });
  if (!enough) return finish('INSUFFICIENT_DATA', 'Not enough exposures to say anything yet.');

  // 2. launch_approved
  const approved =
    e.launchBinding !== null &&
    e.launchBinding.payloadDigest === e.contractDigest &&
    e.launchBinding.approverUserId !== e.author;
  gates.push({
    gate: 'launch_approved',
    passed: approved,
    detail: approved
      ? `launch approved by ${e.launchBinding!.approverUserId} at ${e.launchBinding!.approvedAt}`
      : 'no second-person launch approval bound to this contract',
  });
  if (!approved) return finish('NOT_APPROVED', 'Data from an unapproved launch is not admissible evidence.');

  // 3. spec_integrity
  const nowDigest = await digestPayload(obs.contractAtReadout ?? e.contract);
  const intact = nowDigest === e.contractDigest;
  gates.push({
    gate: 'spec_integrity',
    passed: intact,
    detail: intact
      ? 'metric, variants, allocation and α match the approved contract'
      : 'the contract changed after launch (metric, variants, allocation or α)',
  });
  if (!intact) {
    return finish(
      'INVALID_SPEC_CHANGED',
      'The question changed after the data arrived; no winner can be declared.',
    );
  }

  // 4. sample_ratio
  const srm = sampleRatioMismatch([a.n, b.n], [control.allocation, treatment.allocation]);
  const ratioOk = srm.p >= SRM_P_THRESHOLD;
  gates.push({
    gate: 'sample_ratio',
    passed: ratioOk,
    detail: `χ² = ${srm.chi2.toFixed(2)}, p = ${srm.p.toExponential(2)} (fails below ${SRM_P_THRESHOLD})`,
  });
  if (!ratioOk) {
    return finish(
      'INVALID_SAMPLE_RATIO',
      'Traffic split does not match the plan: assignment is broken, so lift is not trusted.',
    );
  }

  // 5. guardrails (always-valid, harmful direction only)
  const breaches: string[] = [];
  for (const g of e.contract.guardrails) {
    const o = obs.guardrails[g.name];
    if (!o) continue;
    const ga = armOrDefault(o, control.key);
    const gb = armOrDefault(o, treatment.key);
    const gs = msprt(ga, gb, e.tau2);
    const giv = msprtInterval(gs.theta, gs.variance, e.tau2, e.contract.alpha);
    const harmed = g.harm === 'increase' ? giv.lo > 0 : giv.hi < 0;
    if (harmed)
      breaches.push(
        `${g.name} ${g.harm === 'increase' ? 'rose' : 'fell'} (always-valid interval ${fmtPct(giv.lo)} to ${fmtPct(giv.hi)})`,
      );
  }
  gates.push({
    gate: 'guardrails',
    passed: breaches.length === 0,
    detail: breaches.length === 0 ? `${e.contract.guardrails.length} guardrail(s) hold` : breaches.join('; '),
  });
  if (breaches.length > 0)
    return finish('GUARDRAIL_BREACH', `A guardrail was harmed: ${breaches.join('; ')}.`);

  // 6. significance (always-valid)
  const significant = seq.pValue <= e.contract.alpha;
  gates.push({
    gate: 'significance',
    passed: significant,
    detail: `always-valid p = ${seq.pValue.toFixed(4)} (α = ${e.contract.alpha}); a naive fixed-horizon test would show p = ${naive.p.toFixed(4)}`,
  });
  if (!significant) {
    return progress >= 1
      ? finish(
          'NO_DETECTABLE_DIFFERENCE',
          'The planned sample is reached and the evidence does not separate the variants.',
        )
      : finish(
          'KEEP_RUNNING',
          `No decision yet; ${Math.round(progress * 100)} % of the planned sample is in.`,
        );
  }
  const winner = seq.theta > 0 ? treatment.key : control.key;
  return finish(
    'VERIFIED_WINNER',
    `Variant ${winner} wins on ${e.contract.primaryMetric}: every gate passed and the always-valid p-value is ${seq.pValue.toFixed(4)}.`,
  );
}

function fmtPct(x: number): string {
  return `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)} pp`;
}

/**
 * The decision sentence. Written so the normalizer reads it as a
 * single-valued attribute (value:variant) for the experiment's subject, which
 * lets the contradiction engine catch later work that ships the loser.
 */
export function decisionStatement(e: Experiment, r: ExperimentReadout): string {
  if (r.verdict !== 'VERIFIED_WINNER' || !r.winner || !r.lift) {
    throw new Error('only a verified winner can be recorded as a decision');
  }
  const rel = (r.lift.relative * 100).toFixed(1);
  return (
    `Decision: the winning variant for ${e.contract.subject} is ${r.winner}. ` +
    `Experiment ${e.contract.flagKey} measured ${rel}% relative lift on ${e.contract.primaryMetric} ` +
    `(always-valid p = ${r.alwaysValidP.toFixed(4)}).`
  );
}

/**
 * Record a decision. Requires a verified winner, a stopped or running
 * experiment and a decider other than the author: the person who wanted the
 * result is not the person who declares it.
 */
export async function recordDecision(
  e: Experiment,
  r: ExperimentReadout,
  deciderId: string,
  now: Date,
): Promise<Experiment> {
  if (e.state !== 'RUNNING' && e.state !== 'STOPPED') throw new ExperimentStateError(e.state, 'decide');
  if (deciderId === e.author) throw new SelfApprovalError(deciderId);
  const statement = decisionStatement(e, r);
  return {
    ...e,
    state: 'DECIDED',
    stoppedAt: e.stoppedAt ?? now.toISOString(),
    decision: {
      winner: r.winner!,
      decidedBy: deciderId,
      decidedAt: now.toISOString(),
      statement,
      readoutDigest: await digestPayload({
        verdict: r.verdict,
        winner: r.winner,
        arms: r.arms,
        p: r.alwaysValidP,
      }),
    },
  };
}

/** Deterministic traffic simulator (sandbox + benchmarks only; labeled as simulated in the UI). */
export function simulateTraffic(args: {
  variants: VariantSpec[];
  trueRates: Record<string, number>;
  exposures: number;
  rand: () => number;
  binomial: (n: number, p: number, rand: () => number) => number;
  /** Fraction of treatment exposures silently lost (an SRM bug), 0 by default. */
  treatmentLoss?: number;
}): MetricObservation {
  const arms: Record<string, ArmCounts> = {};
  args.variants.forEach((v, i) => {
    let n = Math.round(args.exposures * v.allocation);
    if (i === 1 && args.treatmentLoss) n = Math.round(n * (1 - args.treatmentLoss));
    arms[v.key] = { n, conversions: args.binomial(n, args.trueRates[v.key] ?? 0, args.rand) };
  });
  return { arms };
}
