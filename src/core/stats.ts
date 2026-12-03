/**
 * Statistics used by Decision Experiments. Pure functions, no dependencies,
 * deterministic. Every formula names its source so a reviewer can check it.
 */

/** Standard normal CDF, Φ(z) (Abramowitz & Stegun 7.1.26 via erf; |error| < 1.5e-7). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * (Math.abs(z) / Math.SQRT2));
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-(z * z) / 2);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

/** Inverse standard normal CDF (Acklam's rational approximation; |rel error| < 1.2e-9). */
export function normalQuantile(p: number): number {
  if (p <= 0 || p >= 1) throw new RangeError('normalQuantile: p must be in (0, 1)');
  const a = [
    -39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716,
    2.506628277459239,
  ];
  const b = [
    -54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572,
  ];
  const c = [
    -0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968,
    2.938163982698783,
  ];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1)
    );
  }
  if (p > 1 - lo) return -normalQuantile(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return (
    ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) /
    (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1)
  );
}

/** Wilson score interval for a binomial proportion. */
export function wilsonInterval(successes: number, n: number, z = 1.959964): { lo: number; hi: number } {
  if (n <= 0) return { lo: 0, hi: 1 };
  const p = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { lo: Math.max(0, centre - half), hi: Math.min(1, centre + half) };
}

/**
 * Per-arm sample size for a two-sided two-proportion test (Fleiss, Statistical
 * Methods for Rates and Proportions, eq. 4.14 without continuity correction).
 */
export function sampleSizePerArm(args: {
  baselineRate: number;
  /** Relative minimum detectable effect, e.g. 0.10 for +10 %. */
  relativeMde: number;
  alpha: number;
  power: number;
}): number {
  const p1 = args.baselineRate;
  const p2 = Math.min(0.999999, p1 * (1 + args.relativeMde));
  if (!(p1 > 0 && p1 < 1) || p2 === p1) throw new RangeError('sampleSizePerArm: invalid rates');
  const za = normalQuantile(1 - args.alpha / 2);
  const zb = normalQuantile(args.power);
  const pbar = (p1 + p2) / 2;
  const num = za * Math.sqrt(2 * pbar * (1 - pbar)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2));
  return Math.ceil((num * num) / ((p2 - p1) * (p2 - p1)));
}

export interface ArmCounts {
  /** Exposed units (users) in the arm. */
  n: number;
  /** Units that converted on the metric. */
  conversions: number;
}

/** Pooled two-proportion z-test (fixed horizon). Two-sided p-value. */
export function twoProportionZTest(a: ArmCounts, b: ArmCounts): { z: number; p: number } {
  if (a.n === 0 || b.n === 0) return { z: 0, p: 1 };
  const pa = a.conversions / a.n;
  const pb = b.conversions / b.n;
  const pooled = (a.conversions + b.conversions) / (a.n + b.n);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / a.n + 1 / b.n));
  if (se === 0) return { z: 0, p: 1 };
  const z = (pb - pa) / se;
  return { z, p: 2 * (1 - normalCdf(Math.abs(z))) };
}

/**
 * Mixture sequential probability ratio test (mSPRT) for the difference of two
 * proportions, normal approximation with a N(0, τ²) mixing distribution.
 * Johari, Pekelis & Walsh, "Always Valid Inference" (2017), §4:
 *
 *   Λ = sqrt(V / (V + τ²)) · exp( θ̂² τ² / (2 V (V + τ²)) ),   V = Var(θ̂)
 *
 * Rejecting H0: θ = 0 when Λ ≥ 1/α keeps the type-I error ≤ α under
 * continuous monitoring (any number of looks). The always-valid p-value is
 * the running minimum of 1/Λ, so it can only go down as data arrives.
 */
export function msprt(
  a: ArmCounts,
  b: ArmCounts,
  tau2: number,
): { lambda: number; pValue: number; theta: number; variance: number } {
  if (a.n === 0 || b.n === 0) return { lambda: 1, pValue: 1, theta: 0, variance: Infinity };
  const pa = a.conversions / a.n;
  const pb = b.conversions / b.n;
  // A zero-variance arm (0 % or 100 %) is floored to one pseudo-event so V > 0.
  const va = Math.max(pa * (1 - pa), 1 / a.n) / a.n;
  const vb = Math.max(pb * (1 - pb), 1 / b.n) / b.n;
  const v = va + vb;
  const theta = pb - pa;
  const lambda = Math.sqrt(v / (v + tau2)) * Math.exp((theta * theta * tau2) / (2 * v * (v + tau2)));
  return { lambda, pValue: Math.min(1, 1 / lambda), theta, variance: v };
}

/** Always-valid (1 − α) confidence interval for θ, inverted from the mSPRT. */
export function msprtInterval(
  theta: number,
  variance: number,
  tau2: number,
  alpha: number,
): { lo: number; hi: number } {
  if (!Number.isFinite(variance)) return { lo: -1, hi: 1 };
  const half = Math.sqrt(
    ((2 * variance * (variance + tau2)) / tau2) *
      (Math.log(1 / alpha) + 0.5 * Math.log((variance + tau2) / variance)),
  );
  return { lo: theta - half, hi: theta + half };
}

/**
 * The |z| an mSPRT needs before it can reject, at its best-tuned sample size:
 * min over r = τ²/V of 2(1 + 1/r)(ln(1/α) + ½ ln(1 + r)), square-rooted.
 * ≈ 3.03 for α = 0.05 (vs 1.96 for a single fixed-horizon look).
 */
export function msprtBoundaryZ(alpha: number): number {
  let best = Infinity;
  for (let r = 0.1; r <= 200; r *= 1.02) {
    const g = 2 * (1 + 1 / r) * (Math.log(1 / alpha) + 0.5 * Math.log(1 + r));
    if (g < best) best = g;
  }
  return Math.sqrt(best);
}

/**
 * Per-arm sample for the same power under always-valid monitoring: the fixed
 * sample scaled by ((z_seq + z_β) / (z_{α/2} + z_β))². Peeking-safe costs
 * sample; the planner says so up front instead of hiding it.
 */
export function sequentialSampleSizePerArm(args: {
  baselineRate: number;
  relativeMde: number;
  alpha: number;
  power: number;
}): number {
  const fixed = sampleSizePerArm(args);
  const za = normalQuantile(1 - args.alpha / 2);
  const zb = normalQuantile(args.power);
  const zs = msprtBoundaryZ(args.alpha);
  return Math.ceil(fixed * Math.pow((zs + zb) / (za + zb), 2));
}

/**
 * Sample-ratio-mismatch check: chi-square goodness of fit (1 df) of observed
 * arm sizes against the planned allocation. p < 0.001 is the common industry
 * threshold (Fabijan et al., "Diagnosing Sample Ratio Mismatch", KDD 2019).
 */
export function sampleRatioMismatch(observed: number[], allocation: number[]): { chi2: number; p: number } {
  const total = observed.reduce((s, x) => s + x, 0);
  if (total === 0) return { chi2: 0, p: 1 };
  let chi2 = 0;
  observed.forEach((o, i) => {
    const e = total * (allocation[i] ?? 0);
    if (e > 0) chi2 += ((o - e) * (o - e)) / e;
  });
  // For 2 arms (1 df): P(χ² ≥ x) = 2·(1 − Φ(√x)).
  return { chi2, p: 2 * (1 - normalCdf(Math.sqrt(chi2))) };
}

/** Deterministic PRNG (mulberry32) — simulations and the sandbox only. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Binomial draw by normal approximation (n·p·(1−p) ≥ 9) or exact Bernoulli sum. */
export function binomial(n: number, p: number, rand: () => number): number {
  if (n <= 0) return 0;
  if (n * p * (1 - p) >= 9) {
    // Box–Muller
    const u1 = Math.max(rand(), 1e-12);
    const u2 = rand();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return Math.max(0, Math.min(n, Math.round(n * p + z * Math.sqrt(n * p * (1 - p)))));
  }
  let k = 0;
  for (let i = 0; i < n; i++) if (rand() < p) k += 1;
  return k;
}
