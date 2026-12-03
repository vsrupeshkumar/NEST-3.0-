import {
  approveLaunch,
  decisionStatement,
  designExperiment,
  readExperiment,
  recordDecision,
  rejectLaunch,
  requestLaunch,
  simulateTraffic,
  stopExperiment,
  validateContract,
  type ExperimentContract,
} from '../../src/core/experiments';
import {
  binomial,
  msprt,
  msprtBoundaryZ,
  sequentialSampleSizePerArm,
  mulberry32,
  normalCdf,
  normalQuantile,
  sampleRatioMismatch,
  sampleSizePerArm,
  twoProportionZTest,
  wilsonInterval,
} from '../../src/core/stats';
import { SelfApprovalError } from '../../src/core/approval';
import { analyze, resetFindingIds } from '../../src/core/contradiction';
import { normalizeAll, resetPropositionIds } from '../../src/core/normalizer';
import type { EvidenceRecord } from '../../src/core/types';

const NOW = new Date('2026-12-03T10:00:00Z');

const CONTRACT: ExperimentContract = {
  flagKey: 'checkout-button',
  subject: 'checkout button',
  hypothesis: 'A green checkout button raises completed checkouts.',
  primaryMetric: 'checkout conversion',
  variants: [
    { key: 'A', description: 'blue (current)', allocation: 0.5 },
    { key: 'B', description: 'green', allocation: 0.5 },
  ],
  guardrails: [{ name: 'refund rate', harm: 'increase' }],
  alpha: 0.05,
  power: 0.8,
  baselineRate: 0.1,
  relativeMde: 0.1,
};

async function running() {
  const e = await designExperiment({
    id: 'exp_1',
    tenantId: 't1',
    contract: CONTRACT,
    author: 'alice',
    now: NOW,
  });
  return approveLaunch(requestLaunch(e), 'bob', NOW);
}

describe('stats', () => {
  it('normal CDF and quantile agree with reference values', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.959964)).toBeCloseTo(0.975, 4);
    expect(normalQuantile(0.975)).toBeCloseTo(1.959964, 5);
    expect(normalQuantile(0.8)).toBeCloseTo(0.841621, 5);
    expect(normalQuantile(0.001)).toBeCloseTo(-3.090232, 4);
  });

  it('sample size matches the textbook two-proportion formula (10 % → 11 %, α .05, power .8)', () => {
    // Reference: 14,749 per arm (Fleiss without continuity correction).
    const n = sampleSizePerArm({ baselineRate: 0.1, relativeMde: 0.1, alpha: 0.05, power: 0.8 });
    expect(n).toBeGreaterThanOrEqual(14_700);
    expect(n).toBeLessThanOrEqual(14_800);
  });

  it('z-test and Wilson interval behave at the edges', () => {
    expect(twoProportionZTest({ n: 0, conversions: 0 }, { n: 10, conversions: 1 }).p).toBe(1);
    const w = wilsonInterval(0, 50);
    expect(w.lo).toBe(0);
    expect(w.hi).toBeGreaterThan(0);
  });

  it('mSPRT p-value is 1 with no data and shrinks with a real effect', () => {
    expect(msprt({ n: 0, conversions: 0 }, { n: 0, conversions: 0 }, 1e-4).pValue).toBe(1);
    const small = msprt({ n: 1000, conversions: 100 }, { n: 1000, conversions: 130 }, 1e-4).pValue;
    const large = msprt({ n: 20000, conversions: 2000 }, { n: 20000, conversions: 2600 }, 1e-4).pValue;
    expect(large).toBeLessThan(small);
    expect(large).toBeLessThan(0.001);
  });

  it('flags a sample-ratio mismatch and accepts a fair split', () => {
    expect(sampleRatioMismatch([5000, 5000], [0.5, 0.5]).p).toBeGreaterThan(0.5);
    expect(sampleRatioMismatch([5000, 4600], [0.5, 0.5]).p).toBeLessThan(0.001);
  });

  it('the always-valid boundary is ≈ 3.03 at α = .05 and the sequential plan is ≈ 1.9× the fixed one', () => {
    expect(msprtBoundaryZ(0.05)).toBeGreaterThan(3.0);
    expect(msprtBoundaryZ(0.05)).toBeLessThan(3.06);
    const args = { baselineRate: 0.1, relativeMde: 0.1, alpha: 0.05, power: 0.8 };
    const ratio = sequentialSampleSizePerArm(args) / sampleSizePerArm(args);
    expect(ratio).toBeGreaterThan(1.8);
    expect(ratio).toBeLessThan(2.0);
  });

  it('the PRNG is deterministic', () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});

describe('experiment contract and lifecycle', () => {
  it('rejects invalid contracts', () => {
    expect(validateContract({ ...CONTRACT, flagKey: 'Bad Key' })).toContain(
      'flagKey must be lower-case letters, digits, _ or -',
    );
    expect(validateContract({ ...CONTRACT, variants: [CONTRACT.variants[0]!] }).length).toBeGreaterThan(0);
    expect(validateContract(CONTRACT)).toEqual([]);
  });

  it('the author can never approve their own launch, reject it or record its decision', async () => {
    const e = requestLaunch(
      await designExperiment({ id: 'exp_1', tenantId: 't1', contract: CONTRACT, author: 'alice', now: NOW }),
    );
    expect(() => approveLaunch(e, 'alice', NOW)).toThrow(SelfApprovalError);
    expect(() => rejectLaunch(e, 'alice')).toThrow(SelfApprovalError);
    const r = approveLaunch(e, 'bob', NOW);
    expect(r.state).toBe('RUNNING');
    expect(r.launchBinding?.payloadDigest).toBe(r.contractDigest);
    expect(r.launchBinding?.operation).toBe('launch_experiment');
  });

  it('cannot launch twice or stop a draft', async () => {
    const e = await running();
    expect(() => approveLaunch(e, 'carol', NOW)).toThrow();
    const draft = await designExperiment({
      id: 'exp_2',
      tenantId: 't1',
      contract: CONTRACT,
      author: 'alice',
      now: NOW,
    });
    expect(() => stopExperiment(draft, NOW)).toThrow();
  });
});

describe('readout gates (downgrade only)', () => {
  const big = (a: number, b: number) => ({
    primary: { arms: { A: { n: 20000, conversions: a }, B: { n: 20000, conversions: b } } },
    guardrails: {},
  });

  it('INSUFFICIENT_DATA below the minimum sample', async () => {
    const r = await readExperiment(await running(), {
      primary: { arms: { A: { n: 50, conversions: 5 }, B: { n: 50, conversions: 9 } } },
      guardrails: {},
    });
    expect(r.verdict).toBe('INSUFFICIENT_DATA');
    expect(r.winner).toBeNull();
  });

  it('NOT_APPROVED when the launch was never approved, even with a huge effect', async () => {
    const e = await designExperiment({
      id: 'exp_1',
      tenantId: 't1',
      contract: CONTRACT,
      author: 'alice',
      now: NOW,
    });
    const r = await readExperiment(e, big(2000, 2600));
    expect(r.verdict).toBe('NOT_APPROVED');
  });

  it('INVALID_SPEC_CHANGED when the metric is switched after launch', async () => {
    const r = await readExperiment(await running(), {
      ...big(2000, 2600),
      contractAtReadout: { ...CONTRACT, primaryMetric: 'add-to-cart rate' },
    });
    expect(r.verdict).toBe('INVALID_SPEC_CHANGED');
  });

  it('INVALID_SAMPLE_RATIO when traffic is lost from one arm', async () => {
    const r = await readExperiment(await running(), {
      primary: { arms: { A: { n: 20000, conversions: 2000 }, B: { n: 18800, conversions: 2400 } } },
      guardrails: {},
    });
    expect(r.verdict).toBe('INVALID_SAMPLE_RATIO');
  });

  it('GUARDRAIL_BREACH when the winner harms a guardrail', async () => {
    const r = await readExperiment(await running(), {
      ...big(2000, 2600),
      guardrails: {
        'refund rate': { arms: { A: { n: 20000, conversions: 200 }, B: { n: 20000, conversions: 420 } } },
      },
    });
    expect(r.verdict).toBe('GUARDRAIL_BREACH');
  });

  it('VERIFIED_WINNER only when every gate passes', async () => {
    const r = await readExperiment(await running(), big(2000, 2600));
    expect(r.verdict).toBe('VERIFIED_WINNER');
    expect(r.winner).toBe('B');
    expect(r.gates.every((g) => g.passed)).toBe(true);
    expect(r.lift!.relative).toBeCloseTo(0.3, 5);
    expect(r.lift!.interval.lo).toBeGreaterThan(0);
  });

  it('KEEP_RUNNING when a naive test would already call it but the always-valid test does not', async () => {
    // 10.0 % vs 11.0 % at 6,000 per arm: fixed-horizon p ≈ 0.07 … try a borderline case.
    const r = await readExperiment(await running(), {
      primary: { arms: { A: { n: 6000, conversions: 600 }, B: { n: 6000, conversions: 680 } } },
      guardrails: {},
    });
    expect(r.naiveFixedHorizonP).toBeLessThan(0.05);
    expect(r.verdict).toBe('KEEP_RUNNING');
    expect(r.alwaysValidP).toBeGreaterThan(0.05);
  });

  it('NO_DETECTABLE_DIFFERENCE once the planned sample is in and nothing separates', async () => {
    const e = await running();
    const n = e.plannedSamplePerArm;
    const r = await readExperiment(e, {
      primary: {
        arms: { A: { n, conversions: Math.round(n * 0.1) }, B: { n, conversions: Math.round(n * 0.1) } },
      },
      guardrails: {},
    });
    expect(r.verdict).toBe('NO_DETECTABLE_DIFFERENCE');
  });
});

describe('a verified winner becomes a decision the drift engine enforces', () => {
  it('records the decision (decider ≠ author) and the engine flags shipping the loser', async () => {
    const e = await running();
    const r = await readExperiment(e, {
      primary: { arms: { A: { n: 20000, conversions: 2000 }, B: { n: 20000, conversions: 2600 } } },
      guardrails: {},
    });
    await expect(recordDecision(e, r, 'alice', NOW)).rejects.toThrow(SelfApprovalError);
    const decided = await recordDecision(e, r, 'bob', NOW);
    expect(decided.state).toBe('DECIDED');
    expect(decided.decision!.statement).toBe(decisionStatement(e, r));

    const ev = (
      id: string,
      text: string,
      sourceSystem: 'jira' | 'confluence',
      objectId: string,
    ): EvidenceRecord => ({
      id,
      tenantId: 't1',
      sourceSystem,
      sourceObjectId: objectId,
      canonicalUrl: null,
      extractedText: text,
      sourceVersion: '1',
      observedAt: NOW.toISOString(),
      sourceUpdatedAt: NOW.toISOString(),
      contentDigest: id,
      accessContext: { userId: 'u', retrievedVia: sourceSystem },
      extractionMethod: 'api_field',
      verification: 'unverified',
      staleness: 'current',
    });
    resetPropositionIds();
    resetFindingIds();
    const evidence = [
      ev('ev_decision', decided.decision!.statement, 'confluence', 'confluence:page:42'),
      ev(
        'ev_drift',
        'Update from the squad: we are shipping variant A of the checkout button.',
        'jira',
        'WEB-9:comment:0',
      ),
    ];
    const result = analyze({
      tenantId: 't1',
      evidence,
      propositions: normalizeAll(evidence),
      affectedWork: [],
      now: NOW,
    });
    expect(result.status).toBe('VERIFIED_CONTRADICTION');
    expect(result.findings[0]!.type).toBe('incompatible_requirements');
    expect(result.findings[0]!.supportingEvidenceIds.sort()).toEqual(['ev_decision', 'ev_drift']);

    // Shipping the winner is consistent.
    resetPropositionIds();
    const ok = [
      evidence[0]!,
      ev('ev_ok', 'We are shipping variant B of the checkout button.', 'jira', 'WEB-9:comment:1'),
    ];
    expect(
      analyze({ tenantId: 't1', evidence: ok, propositions: normalizeAll(ok), affectedWork: [], now: NOW })
        .status,
    ).toBe('CONSISTENT');
  });

  it('refuses to write a decision without a verified winner', async () => {
    const e = await running();
    const r = await readExperiment(e, {
      primary: { arms: { A: { n: 50, conversions: 5 }, B: { n: 50, conversions: 9 } } },
      guardrails: {},
    });
    expect(() => decisionStatement(e, r)).toThrow();
  });
});

describe('traffic simulator', () => {
  it('honours allocation and an injected SRM bug', () => {
    const rand = mulberry32(1);
    const obs = simulateTraffic({
      variants: CONTRACT.variants,
      trueRates: { A: 0.1, B: 0.1 },
      exposures: 10000,
      rand,
      binomial,
      treatmentLoss: 0.1,
    });
    expect(obs.arms.A!.n).toBe(5000);
    expect(obs.arms.B!.n).toBe(4500);
  });
});
