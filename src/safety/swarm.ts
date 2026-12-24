/**
 * The swarm: specialists file what does not add up, the challenger throws out what the narrative explains, and the
 * judge says how likely each remaining finding is to be a real error. Nobody changes the case. A person does that.
 */
import model from './model/judge.json';
import { AGENTS, specialists, type AgentId, type Finding } from './agents';
import type { Doubt } from './read';
import {
  READERS,
  askedOf,
  findingOf,
  missingOf,
  signalFor,
  weigh,
  type ReaderName,
  type Signal,
} from './reader';
import { standardChecks } from './standard';
import { twinsOf } from './twins';
import type { Kind, SafetyCase } from './types';

export type Verdict = 'STOP' | 'REVIEW' | 'CLEAR' | 'UNCHECKED';
export interface Ruled extends Finding {
  /** Chance that this is a real error, by the trained judge. */
  chance: number;
  /** The language reader had a say in the chance, so its own limits apply. */
  read?: ReaderName;
  /** Other specialists who point at the same place. */
  backed: AgentId[];
}
export interface Dismissed extends Finding {
  why: string;
}
export interface SwarmResult {
  verdict: Verdict;
  findings: Ruled[];
  dismissed: Dismissed[];
  /** What each specialist filed, before anyone argued with it. */
  filed: Array<{ agent: AgentId; name: string; asks: string; count: number }>;
  standard: ReturnType<typeof standardChecks>;
}
export interface JudgeModel {
  trainedOn: { cases: number; findings: number };
  weights: Record<string, number>;
  stop: number;
  review: number;
}
export const JUDGE = model as unknown as JudgeModel;

const EXCUSES: Record<Exclude<Doubt, 'unsure'>, string> = {
  denied: 'The narrative says it did not happen.',
  past: 'It happened before the drug, not after it.',
  relative: 'It is about a relative, not the patient.',
  asked: 'It is a question. The answer does not say yes.',
  planned: 'It was planned, advised or feared. It is not told as having happened.',
  general: 'It is general knowledge about the drug or the illness, not something told of this patient.',
  part: 'It is told as a sign of the reaction that is already coded.',
  other: 'The narrative gives another reason for it, which is not the reaction.',
};
/** The place a finding points at, so two specialists can be seen to agree. */
export const placeOf = (f: { field: string }): string =>
  f.field.startsWith('criteria') || f.field === 'serious'
    ? 'serious'
    : f.field.replace(/\.(?:value|unit)$/, '');

/** Only ever throws out, never adds, and always says why. */
export function challenge(all: Finding[]): { standing: Finding[]; dismissed: Dismissed[] } {
  const standing: Finding[] = [];
  const dismissed: Dismissed[] = [];
  for (const f of all) {
    const excuse = f.doubts.find((d): d is Exclude<Doubt, 'unsure'> => d !== 'unsure');
    if (excuse) dismissed.push({ ...f, why: EXCUSES[excuse] });
    else if (
      standing.some(
        (s) =>
          s.field === f.field &&
          s.kind === f.kind &&
          s.agent === f.agent &&
          f.kind !== 'missing-event' &&
          f.kind !== 'drug',
      )
    )
      dismissed.push({ ...f, why: 'The same thing was already filed.' });
    else standing.push(f);
  }
  return { standing, dismissed };
}

export function featuresOf(f: Finding, standing: Finding[]): Record<string, number> {
  const place = placeOf(f);
  return {
    bias: 1,
    strength: f.strength,
    unsure: f.doubts.includes('unsure') ? 1 : 0,
    backed: standing.some((s) => s !== f && s.agent !== f.agent && placeOf(s) === place) ? 1 : 0,
    quoted: f.quote ? 1 : 0,
    [`strength:${f.kind}`]: f.strength,
    // Five "missing" events at once are more often one illness told by its signs than five slips.
    crowd:
      f.kind === 'missing-event' ? Math.min(4, standing.filter((s) => s.kind === f.kind).length - 1) / 4 : 0,
    [`kind:${f.kind}`]: 1,
    [`agent:${f.agent}`]: 1,
  };
}
export function judge(f: Finding, standing: Finding[], m: JudgeModel = JUDGE): number {
  let z = 0;
  for (const [k, v] of Object.entries(featuresOf(f, standing))) z += v * (m.weights[k] ?? 0);
  return 1 / (1 + Math.exp(-z));
}

/**
 * How sure the judge must be to stop a case. A missed reason for seriousness stops sooner than the rest: it decides
 * whether the case has to reach the authorities within days.
 */
export const stops = (
  f: Pick<Ruled, 'kind' | 'quote' | 'chance' | 'read'>,
  m: Pick<JudgeModel, 'stop' | 'review'> = JUDGE,
): boolean =>
  f.kind !== 'duplicate' &&
  f.chance >=
    (f.read
      ? READERS[f.read].stop
      : f.kind === 'seriousness' && f.quote
        ? Math.max(m.review, m.stop - 0.15)
        : m.stop);

const readable = (c: SafetyCase): boolean => c.narrative.trim().split(/\s+/).length >= 8;

export function runSwarm(
  c: SafetyCase,
  others: readonly SafetyCase[] = [],
  m: JudgeModel = JUDGE,
  /** What the language reader made of the case, when it has read it (reader.ts). */
  reading: readonly Signal[] | null = null,
): SwarmResult {
  const seats = specialists(c);
  const { standing, dismissed } = challenge(seats.flatMap((s) => s.found));
  const findings: Ruled[] = standing
    .map((f) => ({
      ...f,
      chance: judge(f, standing, m),
      backed: [
        ...new Set(
          standing.filter((s) => s.agent !== f.agent && placeOf(s) === placeOf(f)).map((s) => s.agent),
        ),
      ],
    }))
    .sort((a, b) => b.chance - a.chance);
  if (reading) {
    const weighed = new Set<string>();
    for (const f of findings) {
      const s = signalFor(f, reading);
      if (!s) continue;
      const alone = weigh(s, null);
      f.chance = weigh(s, f.chance >= m.review ? f.chance : null);
      f.read = s.by;
      weighed.add(s.field);
      if (alone >= READERS[s.by].review) f.backed.push('reader');
    }
    // Thrown out by the challenger, and the reader says that the excuse does not hold.
    for (const d of dismissed.splice(0)) {
      const s = missingOf(d) && reading.find((x) => x.field === askedOf(d));
      const chance = s ? weigh(s, null) : 0;
      if (!s || weighed.has(s.field) || chance < READERS[s.by].review) {
        dismissed.push(d);
        continue;
      }
      weighed.add(s.field);
      const f: Finding & { why?: string } = { ...d };
      delete f.why;
      findings.push({ ...f, chance, read: s.by, backed: ['reader'] });
    }
    for (const s of reading) {
      const chance = weigh(s, null);
      if (!s.field.includes('+') && !weighed.has(s.field) && chance >= READERS[s.by].review)
        findings.push({ ...findingOf(c, s), chance, read: s.by, backed: [] });
    }
    findings.sort((a, b) => b.chance - a.chance);
  }
  const twins = twinsOf(c, others);
  for (const t of twins)
    findings.push({
      agent: 'twin', kind: 'duplicate', field: 'id', holds: c.id,
      claim: `${t.other} looks like the same case: same ${t.same.join(', ')}${t.differs.length ? `; different ${t.differs.join(', ')}` : ''}.`,
      quote: null, at: null, doubts: [], strength: t.score, chance: t.score, backed: [],
    }); // prettier-ignore
  const kept = findings.filter(
    (f) => f.kind === 'duplicate' || f.chance >= (f.read ? READERS[f.read] : m).review,
  );
  for (const f of findings)
    if (!kept.includes(f))
      dismissed.push({
        ...f,
        why: `The judge gives it a ${Math.round(f.chance * 100)}% chance of being a real error, too low to spend your time on.`,
      });
  const verdict: Verdict = kept.some((f) => stops(f, m))
    ? 'STOP'
    : kept.length
      ? 'REVIEW'
      : readable(c)
        ? 'CLEAR'
        : 'UNCHECKED';
  return {
    verdict,
    findings: kept,
    dismissed,
    filed: [
      ...seats.map(({ agent, found }) => ({
        agent: agent.id,
        name: agent.name,
        asks: agent.asks,
        count: found.length,
      })),
      {
        agent: 'twin' as const,
        name: 'Duplicates',
        asks: 'Has this case already come in from someone else?',
        count: twins.length,
      },
      ...(reading
        ? [
            {
              agent: 'reader' as const,
              name: 'Language reader',
              asks: 'Is each thing on the record true, according to the report?',
              count: findings.filter((f) => f.agent === 'reader').length,
            },
          ]
        : []),
    ],
    standard: standardChecks(c),
  };
}
export const AGENT_NAMES = Object.fromEntries([
  ...AGENTS.map((a) => [a.id, a.name]),
  ['twin', 'Duplicates'],
  ['reader', 'Language reader'],
]) as Record<AgentId, string>;

// ---------------------------------------------------------------- what a person can do with a finding

const KIND_ASKS: Record<Kind, (f: Finding) => string> = {
  seriousness: () =>
    'Please confirm whether the event met this seriousness criterion, with the dates and the discharge summary if there was a hospital stay.',
  'missing-event': () => 'Please confirm whether this was a separate event, with its start date and outcome.',
  coding: () => 'Please confirm the diagnosis in your own words.',
  outcome: () => 'Please confirm the outcome of the event and the date it was reached.',
  timeline: () =>
    'Please confirm the dates the medicine was started and stopped, and the date the event began.',
  dose: () => 'Please confirm the dose, unit, frequency and route that were actually taken.',
  drug: () => 'Please confirm every medicine being taken at the time, with doses and dates.',
  action: () => 'Please confirm what was done with the medicine after the event.',
  patient: () => 'Please confirm the age, sex and weight of the patient.',
  lab: () => 'Please send the laboratory result with its unit and reference range.',
  duplicate: () => 'Please confirm whether this case has been reported before, and under which number.',
};
/** A draft to the reporter that asks, quotes, and never suggests the answer. */
export function draftQuery(c: SafetyCase, findings: readonly Finding[]): string {
  const asks = findings.map(
    (f, i) =>
      `${i + 1}. ${f.quote ? `Your report says: “${f.quote}”\n   Our record holds: ${f.holds}.\n   ` : ''}${KIND_ASKS[f.kind](f)}`,
  );
  return `About case ${c.id}\n\nThank you for your report. Before we finalise it, we would like to check ${asks.length === 1 ? 'one point' : `${asks.length} points`}.\n\n${asks.join('\n\n')}`;
}

/** The case with one suggested value put in. The case itself is left as it was. */
export function withFix(c: SafetyCase, f: Finding): SafetyCase {
  if (!f.fix) return c;
  const next = structuredClone(c);
  const path = f.fix.field.split('.');
  const last = path.pop()!;
  let at = next as unknown as Record<string, unknown>;
  for (const p of path) at = at[p] as Record<string, unknown>;
  if (Array.isArray(at[last])) (at[last] as unknown[]).push(f.fix.value);
  else at[last] = f.fix.value;
  if (path[0] === 'criteria' && f.fix.value === true) next.serious = true;
  if (path[0] === 'criteria' && f.fix.value === false)
    next.serious = Object.values(next.criteria).some(Boolean);
  if (last === 'outcome' && f.fix.value === 'fatal') [next.criteria.death, next.serious] = [true, true];
  if (
    f.fix.field === 'criteria.death' &&
    f.fix.value === true &&
    next.reactions[0] &&
    !next.reactions.some((r) => r.outcome === 'fatal')
  )
    next.reactions[0].outcome = 'fatal';
  return next;
}
