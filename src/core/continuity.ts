/**
 * Knowledge Continuity — who actually holds the team's decisions?
 *
 * Activity is not knowledge. Code-ownership and activity tools count events
 * ("who touched this most"), so a person who comments "any update?" on every
 * ticket looks like an expert, and the one person who wrote the decision
 * looks like one voice among many. ContextCourt counts KNOWLEDGE: a person
 * knows a subject when they stated a claim about it that the normalizer can
 * read (a decision, a policy, an owner, a threshold), weighted by where it
 * was stated (a decision page outlasts a comment) and how recently.
 *
 *   DOK(p, s) = Σ_events w(kind) · 2^(−age_days / 180)
 *   w(decision) = 1.0   (Confluence page or issue description)
 *   w(claim)    = 0.6   (comment that states a claim)
 *   w(review)   = 0.5   (approved a remediation on the subject)
 *   w(chatter)  = 0     (comment with no claim — activity, not knowledge)
 *
 * A person is a KNOWER of s when DOK ≥ 0.3 and DOK ≥ 0.25 · max_p DOK(p, s).
 * 0.3 = w(claim) · ½: one claim stated within one half-life still counts.
 * (The first benchmark run used 0.5, which let a single month-old comment
 * fall out of knowledge; see benchmarks/RESULTS.md.)
 * Bus factor(s) = number of knowers. The team truck factor is computed with
 * the greedy algorithm of Avelino et al. (ICPC 2016): remove the knower who
 * covers the most subjects until more than half of the subjects have no
 * knower left.
 *
 * Purpose limit (stated in every result): this is handover planning. It is
 * not a performance measure and must not be used as one.
 */
import { UNSPECIFIED_SUBJECT } from './normalizer';
import type { EvidenceRecord, Proposition, SourceSystem } from './types';

export type KnowledgeKind = 'decision' | 'claim' | 'review' | 'chatter';

export interface KnowledgeEvent {
  person: string;
  /** Canonical subject key. */
  subject: string;
  kind: KnowledgeKind;
  sourceSystem: SourceSystem;
  sourceObjectId: string;
  evidenceId: string | null;
  at: string;
}

export interface AuthoredRecord {
  evidence: EvidenceRecord;
  /** Display name or account id of the person who wrote it; null when unknown. */
  author: string | null;
}

export const KNOWLEDGE_WEIGHTS: Record<KnowledgeKind, number> = {
  decision: 1.0,
  claim: 0.6,
  review: 0.5,
  chatter: 0,
};
export const HALF_LIFE_DAYS = 180;
export const KNOWER_MIN_DOK = KNOWLEDGE_WEIGHTS.claim / 2;
export const KNOWER_RELATIVE = 0.25;

/** Person id of an event that documents a subject but credits nobody. */
export const UNATTRIBUTED = '';

export const CONTINUITY_PURPOSE =
  'Handover planning only: shows which decisions too few people can explain. Not a performance measure; do not use it as one.';

const STOP = new Set([
  'the',
  'a',
  'an',
  'this',
  'that',
  'these',
  'those',
  'our',
  'all',
  'any',
  'for',
  'of',
  'and',
]);

/** Canonical subject key: content tokens, singularized, sorted. */
export function subjectKey(subject: string): string {
  if (subject === UNSPECIFIED_SUBJECT) return UNSPECIFIED_SUBJECT;
  const toks = subject
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
  return [...new Set(toks)].sort().join(' ') || UNSPECIFIED_SUBJECT;
}

/** The issue (or page) a record belongs to: "PAY-142:comment:3" → "PAY-142". */
export function containerOf(sourceObjectId: string): string {
  return sourceObjectId.split(':comment:')[0]!;
}

function isDurable(e: EvidenceRecord): boolean {
  return e.sourceSystem === 'confluence' || !e.sourceObjectId.includes(':comment:');
}

/**
 * Turn authored records into knowledge events. Claims become `decision` or
 * `claim` events on their subject; a record with no claim becomes `chatter`
 * on every subject of its container (what activity-based tools would count).
 */
export function eventsFromRecords(
  records: AuthoredRecord[],
  normalize: (e: EvidenceRecord) => Proposition[],
): KnowledgeEvent[] {
  const props = new Map<string, Proposition[]>();
  const containerSubjects = new Map<string, Set<string>>();
  for (const r of records) {
    const ps = normalize(r.evidence);
    props.set(r.evidence.id, ps);
    const c = containerOf(r.evidence.sourceObjectId);
    const set = containerSubjects.get(c) ?? new Set<string>();
    for (const p of ps) set.add(keyFor(p, c));
    containerSubjects.set(c, set);
  }
  const out: KnowledgeEvent[] = [];
  for (const r of records) {
    const ps = props.get(r.evidence.id) ?? [];
    if (!r.author) {
      // Unattributed decision page or description: it still documents the
      // subject, but nobody gains knowledge from it.
      if (ps.length > 0 && isDurable(r.evidence)) {
        for (const s of new Set(ps.map((p) => keyFor(p, containerOf(r.evidence.sourceObjectId))))) {
          out.push({
            person: UNATTRIBUTED,
            subject: s,
            kind: 'decision',
            sourceSystem: r.evidence.sourceSystem,
            sourceObjectId: r.evidence.sourceObjectId,
            evidenceId: r.evidence.id,
            at: r.evidence.sourceUpdatedAt || r.evidence.observedAt,
          });
        }
      }
      continue;
    }
    const base = {
      person: r.author,
      sourceSystem: r.evidence.sourceSystem,
      sourceObjectId: r.evidence.sourceObjectId,
      evidenceId: r.evidence.id,
      at: r.evidence.sourceUpdatedAt || r.evidence.observedAt,
    };
    if (ps.length > 0) {
      const kind: KnowledgeKind = isDurable(r.evidence) ? 'decision' : 'claim';
      const seen = new Set<string>();
      for (const p of ps) {
        const s = keyFor(p, containerOf(r.evidence.sourceObjectId));
        if (seen.has(s)) continue;
        seen.add(s);
        out.push({ ...base, subject: s, kind });
      }
    } else {
      for (const s of containerSubjects.get(containerOf(r.evidence.sourceObjectId)) ?? []) {
        out.push({ ...base, subject: s, kind: 'chatter' });
      }
    }
  }
  return out;
}

function keyFor(p: Proposition, container: string): string {
  const k = subjectKey(p.subject);
  // An unnamed subject is scoped to its container, never pooled across issues.
  return k === UNSPECIFIED_SUBJECT ? `issue:${container}` : k;
}

export interface Contributor {
  person: string;
  dok: number;
  /** All events, chatter included. */
  activity: number;
}

export type SubjectRisk = 'orphaned' | 'critical' | 'watch' | 'healthy';

export interface SubjectContinuity {
  subject: string;
  knowers: Contributor[];
  contributors: Contributor[];
  busFactor: number;
  /** A decision page or issue description states a claim on this subject. */
  documented: boolean;
  sources: string[];
  risk: SubjectRisk;
}

export interface ContinuityRadar {
  purpose: string;
  subjects: SubjectContinuity[];
  truckFactor: number;
  truckFactorPeople: string[];
  people: Array<{ person: string; knows: number; soleHolderOf: number }>;
  summary: { subjects: number; singleHolder: number; undocumentedSingleHolder: number; orphaned: number };
}

function decay(at: string, now: Date): number {
  const t = Date.parse(at);
  if (Number.isNaN(t)) return 1;
  const days = Math.max(0, (now.getTime() - t) / 86_400_000);
  return Math.pow(2, -days / HALF_LIFE_DAYS);
}

function riskOf(busFactor: number, documented: boolean): SubjectRisk {
  if (busFactor === 0) return 'orphaned';
  if (busFactor === 1) return documented ? 'watch' : 'critical';
  return 'healthy';
}

/** Build the continuity radar from knowledge events. Deterministic. */
export function buildRadar(events: KnowledgeEvent[], now: Date): ContinuityRadar {
  const bySubject = new Map<string, KnowledgeEvent[]>();
  for (const e of events) {
    const list = bySubject.get(e.subject) ?? [];
    list.push(e);
    bySubject.set(e.subject, list);
  }
  const subjects: SubjectContinuity[] = [];
  for (const [subject, list] of bySubject) {
    const per = new Map<string, Contributor>();
    for (const e of list) {
      if (e.person === UNATTRIBUTED) continue;
      const c = per.get(e.person) ?? { person: e.person, dok: 0, activity: 0 };
      c.activity += 1;
      c.dok += KNOWLEDGE_WEIGHTS[e.kind] * decay(e.at, now);
      per.set(e.person, c);
    }
    const contributors = [...per.values()]
      .map((c) => ({ ...c, dok: Math.round(c.dok * 1000) / 1000 }))
      .sort((a, b) => b.dok - a.dok || b.activity - a.activity || a.person.localeCompare(b.person));
    const max = contributors[0]?.dok ?? 0;
    const knowers = contributors.filter((c) => c.dok >= KNOWER_MIN_DOK && c.dok >= KNOWER_RELATIVE * max);
    const documented = list.some((e) => e.kind === 'decision');
    subjects.push({
      subject,
      knowers,
      contributors,
      busFactor: knowers.length,
      documented,
      sources: [...new Set(list.map((e) => containerOf(e.sourceObjectId)))].sort(),
      risk: riskOf(knowers.length, documented),
    });
  }
  const order: Record<SubjectRisk, number> = { orphaned: 0, critical: 1, watch: 2, healthy: 3 };
  subjects.sort((a, b) => order[a.risk] - order[b.risk] || a.subject.localeCompare(b.subject));

  const tf = truckFactor(subjects);
  const people = new Map<string, { person: string; knows: number; soleHolderOf: number }>();
  for (const s of subjects) {
    for (const k of s.knowers) {
      const p = people.get(k.person) ?? { person: k.person, knows: 0, soleHolderOf: 0 };
      p.knows += 1;
      if (s.busFactor === 1) p.soleHolderOf += 1;
      people.set(k.person, p);
    }
  }
  return {
    purpose: CONTINUITY_PURPOSE,
    subjects,
    truckFactor: tf.value,
    truckFactorPeople: tf.removed,
    people: [...people.values()].sort(
      (a, b) => b.soleHolderOf - a.soleHolderOf || b.knows - a.knows || a.person.localeCompare(b.person),
    ),
    summary: {
      subjects: subjects.length,
      singleHolder: subjects.filter((s) => s.busFactor === 1).length,
      undocumentedSingleHolder: subjects.filter((s) => s.risk === 'critical').length,
      orphaned: subjects.filter((s) => s.busFactor === 0).length,
    },
  };
}

/** Greedy truck factor (Avelino et al. 2016) over subjects that have a knower. */
export function truckFactor(subjects: Array<{ subject: string; knowers: Array<{ person: string }> }>): {
  value: number;
  removed: string[];
} {
  const covered = subjects
    .filter((s) => s.knowers.length > 0)
    .map((s) => new Set(s.knowers.map((k) => k.person)));
  if (covered.length === 0) return { value: 0, removed: [] };
  const removed: string[] = [];
  const orphanedShare = () => covered.filter((k) => k.size === 0).length / covered.length;
  while (orphanedShare() <= 0.5) {
    const counts = new Map<string, number>();
    for (const k of covered) for (const p of k) counts.set(p, (counts.get(p) ?? 0) + 1);
    if (counts.size === 0) break;
    const [top] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]!;
    removed.push(top);
    for (const k of covered) k.delete(top);
  }
  return { value: removed.length, removed };
}

export interface HandoverItem {
  subject: string;
  remainingKnowers: string[];
  orphaned: boolean;
  documented: boolean;
  /** Best remaining contributor by DOK (may be below the knower threshold). */
  successor: { person: string; dok: number } | null;
  action: string;
  sources: string[];
}

export interface HandoverPlan {
  purpose: string;
  person: string;
  affected: HandoverItem[];
  orphanedCount: number;
  /** Share of the person's subjects that survive the handover (another knower or a decision page). */
  readiness: number;
}

/** What breaks if `person` hands over today, and what to do about each subject. */
export function simulateHandover(radar: ContinuityRadar, person: string): HandoverPlan {
  const affected: HandoverItem[] = [];
  for (const s of radar.subjects) {
    if (!s.knowers.some((k) => k.person === person)) continue;
    const remaining = s.knowers.filter((k) => k.person !== person).map((k) => k.person);
    const successor = s.contributors.find((c) => c.person !== person && c.dok > 0) ?? null;
    const orphaned = remaining.length === 0;
    let action: string;
    if (!orphaned) action = `Covered by ${remaining.join(', ')}.`;
    else if (s.documented && successor)
      action = `Name ${successor.person} as successor and walk them through the decision page.`;
    else if (s.documented)
      action = 'Documented, but nobody else has engaged: name a successor before handover.';
    else if (successor) action = `Write a decision page and review it with ${successor.person}.`;
    else action = 'Write a decision page and name a successor: nobody else has stated anything about this.';
    affected.push({
      subject: s.subject,
      remainingKnowers: remaining,
      orphaned,
      documented: s.documented,
      successor: successor ? { person: successor.person, dok: successor.dok } : null,
      action,
      sources: s.sources,
    });
  }
  affected.sort(
    (a, b) =>
      Number(b.orphaned && !b.documented) - Number(a.orphaned && !a.documented) ||
      a.subject.localeCompare(b.subject),
  );
  const safe = affected.filter((a) => !a.orphaned || a.documented).length;
  return {
    purpose: CONTINUITY_PURPOSE,
    person,
    affected,
    orphanedCount: affected.filter((a) => a.orphaned).length,
    readiness: affected.length === 0 ? 1 : safe / affected.length,
  };
}
