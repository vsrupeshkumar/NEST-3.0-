/**
 * The court's own engine on the recorded run, in the visitor's browser: replay
 * a ruling, rule on a plan they type, or change a decision and see what flips.
 * There is no Meko search here: a typed plan is held against the whole record.
 */
import { buildPlanEvidence, type PlanCheckResult } from '../../core/planCheck';
import { wayThrough, type WayThrough } from '../../core/wayThrough';
import { replayDecision, tryPlan } from '../../meko/caseFile';
import {
  TENANT,
  amendRecord,
  evidenceOf,
  inForce,
  safeDecision,
  type Amendment,
  type DecisionOnRecord,
} from '../../meko/record';
import { changedIds, retryCase } from '../../meko/retry';
import type { CourtRun, Decision, Verdict } from './runs';

export async function replayNow(run: CourtRun, d: Decision): Promise<{ matches: boolean; receipt: string }> {
  const { matches, receipt } = await replayDecision(
    { ...d, decisionIds: d.retrieved.map((r) => r.decisionId) },
    run.record,
    new Date(run.run.ranAt),
    { vocabulary: run.vocabulary },
  );
  return { matches, receipt };
}

/** The plan with the record's words in it, checked here against every decision in force. Null unless it was stopped. */
export async function wayFor(run: CourtRun, author: string, text: string): Promise<WayThrough | null> {
  const record = run.record.filter((d) => inForce(d, run.run.ranAt));
  return wayThrough({
    tenantId: TENANT,
    plan: (await buildPlanEvidence(TENANT, author, text, run.run.ranAt)).evidence,
    record: await Promise.all(record.map(evidenceOf)),
    now: new Date(run.run.ranAt),
    vocabulary: run.vocabulary,
  });
}

export interface LiveRuling extends PlanCheckResult {
  receipt: string;
  way: WayThrough | null;
  /** For a plan that could not be checked: decisions that share its words, closest first. */
  near: DecisionOnRecord[];
}

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z][a-z0-9]{3,}/g) ?? []);

export async function ruleOn(run: CourtRun, text: string): Promise<LiveRuling> {
  const now = new Date(run.run.ranAt);
  const record = run.record.filter((d) => inForce(d, run.run.ranAt));
  const { evidence: plan } = await buildPlanEvidence(TENANT, 'you', text, run.run.ranAt);
  const { result, receipt } = await tryPlan({
    plan,
    record: await Promise.all(record.map(evidenceOf)),
    now,
    vocabulary: run.vocabulary,
  });
  const asked = words(text);
  const near =
    result.verdict === 'UNCHECKED'
      ? record
          .filter((d) => !d.restricted)
          .map((d) => ({ d, shared: [...words(d.text)].filter((w) => asked.has(w)).length }))
          .filter((x) => x.shared > 1)
          .sort((a, b) => b.shared - a.shared)
          .slice(0, 3)
          .map((x) => x.d)
      : [];
  return { ...result, receipt, near, way: await wayFor(run, 'you', text) };
}

export interface LiveFlip {
  planId: string;
  author: string;
  planText: string;
  from: Verdict;
  to: Verdict;
  because: string[];
  /** Whether the old ruling had read any of the decisions behind the flip. */
  readIt: boolean;
}

/** Every recorded ruling tried again under a changed record. Nothing is stored. */
export async function flipsFor(run: CourtRun, change: Amendment): Promise<LiveFlip[]> {
  const now = new Date(run.run.ranAt);
  const next = amendRecord(run.record, change, now).map(safeDecision);
  const changed = changedIds(run.record.map(safeDecision), next);
  const flips: LiveFlip[] = [];
  for (const d of run.run.decisions) {
    const read = d.retrieved.map((r) => ({ id: r.decisionId }));
    const r = await retryCase(
      {
        author: d.author,
        as_of: run.run.ranAt,
        plan: d.planText,
        verdict: d.verdict,
        vocabulary: run.vocabulary,
        but_for: d.butFor as never,
        record: read,
      },
      changed,
      next,
      now,
    );
    if (r.verdict === d.verdict) continue;
    flips.push({
      planId: d.planId,
      author: d.author,
      planText: d.planText,
      from: d.verdict,
      to: r.verdict,
      because: r.because,
      readIt: r.because.some((id) => read.some((x) => x.id === id)),
    });
  }
  return flips;
}
