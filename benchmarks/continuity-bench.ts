/**
 * Knowledge-continuity benchmark: which subjects have only one person who can
 * explain them, and what is orphaned when someone hands over?
 *
 * Synthetic organisations with planted ground truth (seeded, deterministic).
 * Each subject has 1–4 TRUE knowers who state its rule in Jira or Confluence.
 * Around them, realistic noise:
 *   - hub people (a PM, a scrum master) chatter on most tickets;
 *   - others drop "+1" and "any update?" comments;
 *   - ECHOES: a non-knower sometimes restates the rule ("As discussed, …"),
 *     which a claim-based method will wrongly count — kept in on purpose.
 *
 * Methods compared (approach classes, not vendor code):
 *   - distinct-contributors — bus factor = people who touched the ticket
 *   - activity-share        — owners = people with ≥ 20 % of the events
 *                             (contribution-volume ownership, as code-ownership
 *                             tools do with lines of code, applied to tickets)
 *   - contextcourt          — claim-weighted degree of knowledge (core/continuity.ts)
 *
 * The ContextCourt arm runs the PRODUCTION pipeline: the real normalizer reads
 * the generated text, `eventsFromRecords` builds events, `buildRadar` decides.
 */
import {
  buildRadar,
  eventsFromRecords,
  truckFactor,
  type AuthoredRecord,
  type KnowledgeEvent,
} from '../src/core/continuity';
import { normalizeEvidence } from '../src/core/normalizer';
import { mulberry32 } from '../src/core/stats';
import type { EvidenceRecord } from '../src/core/types';

export interface ContinuityBenchConfig {
  orgs: number;
  people: number;
  subjects: number;
  echoRate: number;
  seed: number;
}
export const DEFAULT_CONTINUITY_BENCH: ContinuityBenchConfig = {
  orgs: 30,
  people: 14,
  subjects: 36,
  echoRate: 0.15,
  seed: 7,
};

const NAMES = [
  'ledger export',
  'vendor onboarding',
  'refund workflow',
  'invoice matching',
  'card disputes',
  'payout schedule',
  'tax reporting',
  'fraud scoring',
  'search ranking',
  'session storage',
  'audit logging',
  'access reviews',
  'release train',
  'feature toggles',
  'incident paging',
  'backup rotation',
  'schema migrations',
  'rate limiting',
  'email delivery',
  'pricing tiers',
  'trial extensions',
  'data exports',
  'partner webhooks',
  'mobile signing',
  'consent banners',
  'key rotation',
  'query caching',
  'billing retries',
  'seat licensing',
  'sandbox resets',
  'locale fallbacks',
  'support macros',
  'quota alerts',
  'cdn purges',
  'token expiry',
  'report scheduling',
  'warehouse loads',
  'cohort exports',
  'device enrolment',
  'contract renewals',
];
const TEAMS = ['Core', 'Platform', 'Payments', 'Growth', 'Infra', 'Data'];
const CHATTER = [
  'Any update on this?',
  'Thanks!',
  '+1',
  'Bumping this.',
  'Can someone take a look?',
  'Moved to In Progress.',
  'Ping.',
  'Following.',
];

function claimFor(subject: string, rand: () => number): string {
  const r = rand();
  const name = subject[0]!.toUpperCase() + subject.slice(1);
  if (r < 0.4) return `${name} requires finance approval.`;
  if (r < 0.7) return `The owner of ${subject} is the ${TEAMS[Math.floor(rand() * TEAMS.length)]} team.`;
  return `The retention period for ${subject} is ${[7, 14, 30, 90][Math.floor(rand() * 4)]} days.`;
}

function ev(
  id: string,
  objectId: string,
  text: string,
  at: string,
  source: 'jira' | 'confluence',
): EvidenceRecord {
  return {
    id,
    tenantId: 'bench',
    sourceSystem: source,
    sourceObjectId: objectId,
    canonicalUrl: null,
    extractedText: text,
    sourceVersion: at,
    observedAt: at,
    sourceUpdatedAt: at,
    contentDigest: id,
    accessContext: { userId: 'bench', retrievedVia: source },
    extractionMethod: 'api_field',
    verification: 'unverified',
    staleness: 'current',
  };
}

export interface Org {
  records: AuthoredRecord[];
  truth: Map<string, Set<string>>; // subject name → true knowers
  people: string[];
}

export function generateOrg(cfg: ContinuityBenchConfig, orgIndex: number): Org {
  const rand = mulberry32(cfg.seed * 1_000_003 + orgIndex);
  const people = Array.from({ length: cfg.people }, (_, i) => `person-${String(i + 1).padStart(2, '0')}`);
  const hubs = people.slice(0, 2);
  // Key people: knowledge is skewed toward the first few non-hub people.
  const weights = people.map((_, i) => (i < 2 ? 0.2 : 1 / Math.sqrt(i - 1)));
  const pick = (exclude: Set<string>) => {
    const total = people.reduce((s, p, i) => s + (exclude.has(p) ? 0 : weights[i]!), 0);
    let x = rand() * total;
    for (let i = 0; i < people.length; i++) {
      if (exclude.has(people[i]!)) continue;
      x -= weights[i]!;
      if (x <= 0) return people[i]!;
    }
    return people.find((p) => !exclude.has(p))!;
  };
  const records: AuthoredRecord[] = [];
  const truth = new Map<string, Set<string>>();
  const subjects = NAMES.slice(0, cfg.subjects);
  const day = (d: number) => new Date(Date.UTC(2026, 10, 30) - d * 86_400_000).toISOString();
  subjects.forEach((subject, si) => {
    const r = rand();
    const k = r < 0.35 ? 1 : r < 0.7 ? 2 : r < 0.9 ? 3 : 4;
    const knowers = new Set<string>();
    while (knowers.size < k) knowers.add(pick(knowers));
    truth.set(subject, knowers);
    const issue = `SUB-${si + 1}`;
    let c = 0;
    const claim = claimFor(subject, rand);
    const ks = [...knowers];
    // First knower states it durably (description or decision page) 60 % of the time.
    if (rand() < 0.6) {
      const onPage = rand() < 0.5;
      records.push({
        evidence: ev(
          `e-${orgIndex}-${si}-d`,
          onPage ? `confluence:page:${si}` : issue,
          claim,
          day(Math.floor(rand() * 60)),
          onPage ? 'confluence' : 'jira',
        ),
        author: ks[0]!,
      });
    } else {
      records.push({
        evidence: ev(
          `e-${orgIndex}-${si}-c${c}`,
          `${issue}:comment:${c++}`,
          claim,
          day(Math.floor(rand() * 60)),
          'jira',
        ),
        author: ks[0]!,
      });
    }
    for (const kn of ks.slice(1)) {
      records.push({
        evidence: ev(
          `e-${orgIndex}-${si}-c${c}`,
          `${issue}:comment:${c++}`,
          claimFor(subject, () => 0.2),
          day(Math.floor(rand() * 60)),
          'jira',
        ),
        author: kn,
      });
    }
    // Knowers sometimes restate (more claim events for them).
    for (const kn of ks) {
      if (rand() < 0.4) {
        records.push({
          evidence: ev(
            `e-${orgIndex}-${si}-c${c}`,
            `${issue}:comment:${c++}`,
            claim,
            day(Math.floor(rand() * 60)),
            'jira',
          ),
          author: kn,
        });
      }
    }
    // Hub chatter: heavy.
    for (const h of hubs) {
      const n = 2 + Math.floor(rand() * 6);
      for (let i = 0; i < n; i++) {
        records.push({
          evidence: ev(
            `e-${orgIndex}-${si}-c${c}`,
            `${issue}:comment:${c++}`,
            CHATTER[Math.floor(rand() * CHATTER.length)]!,
            day(Math.floor(rand() * 60)),
            'jira',
          ),
          author: h,
        });
      }
    }
    // Drive-by chatter.
    const drive = Math.floor(rand() * 5);
    for (let i = 0; i < drive; i++) {
      records.push({
        evidence: ev(
          `e-${orgIndex}-${si}-c${c}`,
          `${issue}:comment:${c++}`,
          CHATTER[Math.floor(rand() * CHATTER.length)]!,
          day(Math.floor(rand() * 60)),
          'jira',
        ),
        author: pick(new Set()),
      });
    }
    // Echo: a non-knower restates the rule.
    if (rand() < cfg.echoRate) {
      const echoer = pick(knowers);
      records.push({
        evidence: ev(
          `e-${orgIndex}-${si}-c${c}`,
          `${issue}:comment:${c++}`,
          `As discussed, ${claim[0]!.toLowerCase()}${claim.slice(1)}`,
          day(Math.floor(rand() * 60)),
          'jira',
        ),
        author: echoer,
      });
    }
  });
  return { records, truth, people };
}

export type ContinuityMethod = 'distinct-contributors' | 'activity-share' | 'contextcourt';
export const CONTINUITY_METHODS: ContinuityMethod[] = [
  'distinct-contributors',
  'activity-share',
  'contextcourt',
];

/** Predicted knowers per container (issue/page group) for each method. */
function predictKnowers(
  method: ContinuityMethod,
  events: KnowledgeEvent[],
  now: Date,
): Map<string, Set<string>> {
  if (method === 'contextcourt') {
    const radar = buildRadar(events, now);
    return new Map(radar.subjects.map((s) => [s.subject, new Set(s.knowers.map((k) => k.person))]));
  }
  const bySubject = new Map<string, Map<string, number>>();
  for (const e of events) {
    const m = bySubject.get(e.subject) ?? new Map<string, number>();
    m.set(e.person, (m.get(e.person) ?? 0) + 1);
    bySubject.set(e.subject, m);
  }
  const out = new Map<string, Set<string>>();
  for (const [s, m] of bySubject) {
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    const people = [...m.entries()]
      .filter(([, n]) => (method === 'distinct-contributors' ? n > 0 : n / total >= 0.2))
      .map(([p]) => p);
    out.set(s, new Set(people));
  }
  return out;
}

export interface MethodScore {
  atRisk: { tp: number; fp: number; fn: number; precision: number; recall: number; f1: number };
  /** Micro-F1 of "orphaned if X hands over", over every person in every org. */
  handoverF1: number;
  /** Mean |predicted truck factor − true truck factor|. */
  truckFactorMAE: number;
}

export interface ContinuityBenchReport {
  config: ContinuityBenchConfig;
  subjectsEvaluated: number;
  trueAtRiskShare: number;
  results: Record<ContinuityMethod, MethodScore>;
}

function prf(tp: number, fp: number, fn: number) {
  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn ? tp / (tp + fn) : 0;
  return {
    tp,
    fp,
    fn,
    precision,
    recall,
    f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
  };
}

export function runContinuityBench(
  cfg: ContinuityBenchConfig = DEFAULT_CONTINUITY_BENCH,
): ContinuityBenchReport {
  const now = new Date('2026-12-03T00:00:00Z');
  const acc: Record<
    ContinuityMethod,
    { tp: number; fp: number; fn: number; htp: number; hfp: number; hfn: number; tfErr: number }
  > = {
    'distinct-contributors': { tp: 0, fp: 0, fn: 0, htp: 0, hfp: 0, hfn: 0, tfErr: 0 },
    'activity-share': { tp: 0, fp: 0, fn: 0, htp: 0, hfp: 0, hfn: 0, tfErr: 0 },
    contextcourt: { tp: 0, fp: 0, fn: 0, htp: 0, hfp: 0, hfn: 0, tfErr: 0 },
  };
  let evaluated = 0;
  let trueAtRisk = 0;
  for (let o = 0; o < cfg.orgs; o++) {
    const org = generateOrg(cfg, o);
    const events = eventsFromRecords(org.records, normalizeEvidence);
    // Map subject key (as the pipeline names it) → ground-truth subject name.
    const keyOf = new Map<string, string>();
    for (const e of events) {
      if (e.kind === 'chatter') continue;
      const issue = e.sourceObjectId.split(':comment:')[0]!;
      const idx = issue.startsWith('confluence:page:')
        ? Number(issue.split(':')[2])
        : Number(issue.slice(4)) - 1;
      keyOf.set(e.subject, NAMES[idx]!);
    }
    const trueTF = truckFactor(
      [...org.truth.entries()].map(([subject, k]) => ({
        subject,
        knowers: [...k].map((person) => ({ person })),
      })),
    ).value;
    for (const method of CONTINUITY_METHODS) {
      const pred = predictKnowers(method, events, now);
      const byName = new Map<string, Set<string>>();
      for (const [key, set] of pred) {
        const name = keyOf.get(key);
        if (!name) continue;
        const merged = byName.get(name) ?? new Set<string>();
        for (const p of set) merged.add(p);
        byName.set(name, merged);
      }
      const a = acc[method];
      for (const [subject, truthSet] of org.truth) {
        const predicted = byName.get(subject) ?? new Set<string>();
        const tr = truthSet.size <= 1;
        const pr = predicted.size <= 1;
        if (tr && pr) a.tp += 1;
        else if (!tr && pr) a.fp += 1;
        else if (tr && !pr) a.fn += 1;
        // Handover: for each person, is this subject orphaned if they leave?
        for (const person of org.people) {
          const tOrphan = truthSet.has(person) && truthSet.size === 1;
          const pOrphan = predicted.has(person) && predicted.size === 1;
          if (tOrphan && pOrphan) a.htp += 1;
          else if (!tOrphan && pOrphan) a.hfp += 1;
          else if (tOrphan && !pOrphan) a.hfn += 1;
        }
      }
      const predTF = truckFactor(
        [...byName.entries()].map(([subject, k]) => ({
          subject,
          knowers: [...k].map((person) => ({ person })),
        })),
      ).value;
      a.tfErr += Math.abs(predTF - trueTF);
    }
    for (const k of org.truth.values()) {
      evaluated += 1;
      if (k.size <= 1) trueAtRisk += 1;
    }
  }
  const results = {} as Record<ContinuityMethod, MethodScore>;
  for (const m of CONTINUITY_METHODS) {
    const a = acc[m];
    results[m] = {
      atRisk: prf(a.tp, a.fp, a.fn),
      handoverF1: prf(a.htp, a.hfp, a.hfn).f1,
      truckFactorMAE: a.tfErr / cfg.orgs,
    };
  }
  return {
    config: cfg,
    subjectsEvaluated: evaluated,
    trueAtRiskShare: trueAtRisk / Math.max(1, evaluated),
    results,
  };
}
