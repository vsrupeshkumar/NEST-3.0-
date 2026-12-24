/**
 * What a change to the record does to one past ruling. Three different things
 * can change, and only the first is a different answer:
 *
 *   verdict   the plan is ruled on differently
 *   reason    same verdict, but the words or dates it rests on are not the same
 *   none      nothing it rests on changed
 *
 * A gate that reports only changed verdicts says nothing about a plan that
 * still passes for a reason nobody has read yet. Browser-safe.
 */
import { checkPlan, planEvidenceFrom, type PlanCheckResult, type PlanVerdict } from '../core/planCheck';
import { resetPropositionIds } from '../core/normalizer';
import type { CaseFile } from './caseFile';
import { TENANT, byCodePoint, evidenceOf, type DecisionOnRecord } from './record';
import type { Retried } from './retry';

export type Effect = 'verdict' | 'reason' | 'none';

/** A decision a ruling rests on, in the words it was read in. */
export interface Rests {
  id: string;
  quote: string;
}
export interface Impact {
  planId: string;
  author: string;
  plan: string;
  effect: Effect;
  from: PlanVerdict;
  to: PlanVerdict;
  oldReceipt: string;
  receipt: string;
  /** What it rested on, and what it rests on now. */
  before: Rests[];
  after: Rests[];
}

interface Ruled {
  conflicts: ReadonlyArray<{ decisionEvidenceId: string; decisionQuote: string }>;
  followed: ReadonlyArray<{ decisionEvidenceId: string; decisionQuote: string }>;
  disputes?: ReadonlyArray<{ quotes: readonly string[]; evidenceIds: readonly string[] }> | undefined;
}

export function restsOn(r: Ruled): Rests[] {
  const all = [
    ...r.conflicts.map((c) => ({ id: c.decisionEvidenceId, quote: c.decisionQuote })),
    ...r.followed.map((f) => ({ id: f.decisionEvidenceId, quote: f.decisionQuote })),
    ...(r.disputes ?? []).flatMap((d) => d.evidenceIds.map((id, i) => ({ id, quote: d.quotes[i] ?? '' }))),
  ];
  const seen = new Set<string>();
  return all
    .filter((x) => !seen.has(`${x.id}\n${x.quote}`) && seen.add(`${x.id}\n${x.quote}`))
    .sort((a, b) => byCodePoint(`${a.id}\n${a.quote}`, `${b.id}\n${b.quote}`));
}

export function impactOf(file: CaseFile, now: Retried): Impact {
  const before = restsOn(file);
  // Case files from before disputes were kept cannot be compared on them.
  const after = restsOn(file.disputes ? now.result : { ...now.result, disputes: [] });
  const effect: Effect =
    now.verdict !== file.verdict
      ? 'verdict'
      : JSON.stringify(before) !== JSON.stringify(after)
        ? 'reason'
        : 'none';
  return {
    planId: file.plan_id,
    author: file.author,
    plan: file.plan,
    effect,
    from: file.verdict,
    to: now.verdict,
    oldReceipt: file.receipt,
    receipt: now.receipt,
    before,
    after,
  };
}

/** How sure a set is known to be the smallest. */
export type Proof = 'every-subset' | 'best-found';
export interface SupportSets {
  verdict: PlanVerdict;
  /** The fewest decisions that give this verdict on their own. */
  enough: string[];
  /** The fewest decisions without which it is a different verdict; null when it holds with none. */
  needed: string[] | null;
  proof: Proof;
  checks: number;
}

/** Every subset is tried up to here: 2^8 checks. */
const EXHAUSTIVE = 8;

/**
 * The smallest set of decisions that carries a verdict, and the smallest that
 * breaks it. Run when somebody asks why, never on the gate's own path.
 */
export async function supportSets(
  file: Pick<CaseFile, 'author' | 'plan' | 'as_of' | 'vocabulary' | 'verdict'>,
  record: readonly DecisionOnRecord[],
): Promise<SupportSets> {
  const plan = await planEvidenceFrom(TENANT, file.author, file.plan, file.as_of);
  const evidence = await Promise.all(record.map(evidenceOf));
  let checks = 0;
  const run = (ids: ReadonlySet<string>): PlanCheckResult => {
    checks++;
    resetPropositionIds();
    return checkPlan({
      tenantId: TENANT,
      plan,
      record: evidence.filter((e) => ids.has(e.id)),
      now: new Date(file.as_of),
      vocabulary: file.vocabulary,
    });
  };
  const all = new Set(evidence.map((e) => e.id));
  const whole = run(all);
  const { verdict } = whole;
  // Only what the ruling names can carry it; the rest is tried when it is few enough to try all.
  const named = [...new Set(restsOn(whole).map((r) => r.id))];
  const pool = all.size <= EXHAUSTIVE ? [...all].sort(byCodePoint) : named.sort(byCodePoint);
  const proof: Proof = all.size <= EXHAUSTIVE ? 'every-subset' : 'best-found';
  const subsets = pool.length <= EXHAUSTIVE ? bySize(pool) : pool.map((id) => [id]);
  const enough = subsets.find((s) => run(new Set(s)).verdict === verdict) ?? pool;
  const needed =
    subsets.find(
      (s) => s.length > 0 && run(new Set([...all].filter((id) => !s.includes(id)))).verdict !== verdict,
    ) ?? null;
  return { verdict, enough, needed, proof, checks };
}

function bySize(ids: string[]): string[][] {
  const out: string[][] = [];
  for (let m = 0; m < 2 ** ids.length; m++) out.push(ids.filter((_, i) => (m >> i) & 1));
  return out.sort((a, b) => a.length - b.length || byCodePoint(a.join(), b.join()));
}
