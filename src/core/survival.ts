/**
 * Decision survival analysis.
 *
 * How long does a stated decision or rule stay uncontradicted? Each stated
 * claim is followed from when it was stated until the first VERIFIED
 * contradiction that cites it (an event), or until now (censored: not yet
 * contradicted). Kaplan–Meier estimates the survival curve with Greenwood
 * standard errors and log-log confidence intervals, and a log-rank test
 * compares documented decisions (pages, issue descriptions) with decisions
 * made only in comments.
 *
 * The event time is when the contradiction became detectable — the date the
 * later of the two statements was written — not when someone happened to run
 * an analysis. When that date is unknown, the finding's detection time is used.
 */
import type { Finding } from './types';
import type { KnowledgeEvent } from './continuity';
import { normalCdf, normalQuantile } from './stats';

export interface SurvivalObservation {
  /** Days from statement to contradiction or censoring. */
  time: number;
  event: boolean;
  subject: string;
  group: 'documented' | 'comment';
  evidenceId: string;
}

export interface KmStep {
  time: number;
  atRisk: number;
  events: number;
  censored: number;
  survival: number;
  lower: number;
  upper: number;
}

export interface KmCurve {
  n: number;
  events: number;
  steps: KmStep[];
  /** Days until half the decisions are contradicted; null when not reached. */
  median: number | null;
}

const DAY = 86_400_000;

/** Kaplan–Meier with Greenwood variance and log-log 95% (or `level`) intervals. */
export function kaplanMeier(obs: Array<{ time: number; event: boolean }>, level = 0.95): KmCurve {
  const z = normalQuantile(1 - (1 - level) / 2);
  const times = [...new Set(obs.map((o) => o.time))].sort((a, b) => a - b);
  let s = 1;
  let greenwood = 0;
  let atRisk = obs.length;
  const steps: KmStep[] = [];
  let median: number | null = null;
  for (const t of times) {
    const here = obs.filter((o) => o.time === t);
    const d = here.filter((o) => o.event).length;
    const c = here.length - d;
    if (d > 0) {
      s *= 1 - d / atRisk;
      if (atRisk > d) greenwood += d / (atRisk * (atRisk - d));
    }
    let lower = s;
    let upper = s;
    if (s > 0 && s < 1 && greenwood > 0) {
      const se = Math.sqrt(greenwood) / Math.abs(Math.log(s));
      const ll = Math.log(-Math.log(s));
      lower = Math.exp(-Math.exp(ll + z * se));
      upper = Math.exp(-Math.exp(ll - z * se));
    }
    if (d > 0) steps.push({ time: t, atRisk, events: d, censored: c, survival: s, lower, upper });
    else if (c > 0) steps.push({ time: t, atRisk, events: 0, censored: c, survival: s, lower, upper });
    if (median === null && s <= 0.5) median = t;
    atRisk -= here.length;
  }
  return { n: obs.length, events: obs.filter((o) => o.event).length, steps, median };
}

/** Two-group log-rank test (chi-square, 1 df). */
export function logRank(
  a: Array<{ time: number; event: boolean }>,
  b: Array<{ time: number; event: boolean }>,
): { chi2: number; p: number; observedA: number; expectedA: number } {
  const all = [...a.map((o) => ({ ...o, g: 0 })), ...b.map((o) => ({ ...o, g: 1 }))];
  const times = [...new Set(all.filter((o) => o.event).map((o) => o.time))].sort((x, y) => x - y);
  let o1 = 0;
  let e1 = 0;
  let v = 0;
  for (const t of times) {
    const risk = all.filter((o) => o.time >= t);
    const n = risk.length;
    const n1 = risk.filter((o) => o.g === 0).length;
    const d = all.filter((o) => o.time === t && o.event).length;
    const d1 = all.filter((o) => o.time === t && o.event && o.g === 0).length;
    o1 += d1;
    e1 += (d * n1) / n;
    if (n > 1) v += (d * (n1 / n) * (1 - n1 / n) * (n - d)) / (n - 1);
  }
  if (v <= 0) return { chi2: 0, p: 1, observedA: o1, expectedA: e1 };
  const chi2 = (o1 - e1) ** 2 / v;
  return { chi2, p: 2 * (1 - normalCdf(Math.sqrt(chi2))), observedA: o1, expectedA: e1 };
}

/**
 * Observations from captured knowledge and stored findings. One observation
 * per stated decision/claim (deduplicated by evidence id and subject).
 */
export function survivalObservations(
  knowledge: KnowledgeEvent[],
  findings: Finding[],
  now: Date = new Date(),
  /** Receives evidence ids of statements that contradicted an earlier one when written. */
  drift?: string[],
): SurvivalObservation[] {
  const statedAt = new Map<string, number>();
  for (const k of knowledge) {
    if (!k.evidenceId) continue;
    const t = Date.parse(k.at);
    if (!Number.isNaN(t)) statedAt.set(k.evidenceId, Math.min(statedAt.get(k.evidenceId) ?? t, t));
  }
  const verified = findings.filter((f) => f.status === 'VERIFIED_CONTRADICTION');
  const seen = new Set<string>();
  const out: SurvivalObservation[] = [];
  for (const k of knowledge) {
    if (!k.evidenceId || (k.kind !== 'decision' && k.kind !== 'claim')) continue;
    const key = `${k.evidenceId}|${k.subject}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const start = statedAt.get(k.evidenceId);
    if (start === undefined) continue;
    let first: number | null = null;
    let bornInConflict = false;
    for (const f of verified) {
      if (!f.supportingEvidenceIds.includes(k.evidenceId)) continue;
      for (const id of f.supportingEvidenceIds) {
        if (id === k.evidenceId) continue;
        const other = statedAt.get(id) ?? Date.parse(f.detectedAt);
        if (Number.isNaN(other)) continue;
        // The opposing statement came first: this one IS the drift, not a
        // decision that was later contradicted. It leaves the risk set.
        if (other < start) bornInConflict = true;
        else if (first === null || other < first) first = other;
      }
    }
    if (bornInConflict) {
      drift?.push(k.evidenceId);
      continue;
    }
    const end = first ?? now.getTime();
    out.push({
      time: Math.max(0, Math.round(((end - start) / DAY) * 10) / 10),
      event: first !== null,
      subject: k.subject,
      group:
        k.sourceSystem === 'confluence' || !/:comment:/.test(k.sourceObjectId) ? 'documented' : 'comment',
      evidenceId: k.evidenceId,
    });
  }
  return out;
}

export interface SurvivalReport {
  purpose: string;
  overall: KmCurve;
  documented: KmCurve;
  comment: KmCurve;
  logRank: ReturnType<typeof logRank>;
  bySubject: Array<{
    subject: string;
    n: number;
    contradicted: number;
    firstContradictionDays: number | null;
  }>;
  /** Statements that contradicted an earlier decision when written: drift, not followed as decisions. */
  driftStatements: number;
  caveat: string;
}

export function survivalReport(obs: SurvivalObservation[], driftStatements = 0): SurvivalReport {
  const doc = obs.filter((o) => o.group === 'documented');
  const com = obs.filter((o) => o.group === 'comment');
  const subjects = new Map<string, SurvivalObservation[]>();
  for (const o of obs) subjects.set(o.subject, [...(subjects.get(o.subject) ?? []), o]);
  return {
    purpose: 'How long stated decisions stay uncontradicted. Not a measure of any person.',
    overall: kaplanMeier(obs),
    documented: kaplanMeier(doc),
    comment: kaplanMeier(com),
    logRank: logRank(doc, com),
    bySubject: [...subjects.entries()]
      .map(([subject, list]) => {
        const hit = list.filter((o) => o.event).map((o) => o.time);
        return {
          subject,
          n: list.length,
          contradicted: hit.length,
          firstContradictionDays: hit.length ? Math.min(...hit) : null,
        };
      })
      .sort((x, y) => y.contradicted - x.contradicted || x.subject.localeCompare(y.subject)),
    driftStatements,
    caveat:
      obs.length < 30
        ? `Only ${obs.length} decisions observed: intervals are wide and the log-rank test has little power.`
        : 'Survival assumes contradictions are found when they become detectable; unanalyzed issues are censored.',
  };
}
