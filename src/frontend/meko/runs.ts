/**
 * The two recorded Meko court runs, read straight from the files the court
 * wrote (`npm run meko` and `npm run meko:science`). Nothing here is
 * edited: the view shows what the run recorded, receipts and all. What the page
 * works out itself (live.ts) is labelled as done in the browser.
 */
import teamRun from '../../../docs/contextcon/run.json';
import scienceRun from '../../../docs/contextcon/science-run.json';

import type { DecisionOnRecord } from '../../meko/record';
import type { ButFor } from '../../core/causation';

export type Verdict = 'STOP' | 'REVIEW' | 'CLEAR' | 'UNCHECKED';

export interface Retrieved {
  memoryId: string;
  decisionId: string;
  score: number;
}
export interface Conflict {
  level: string;
  type: string;
  planQuote: string;
  decisionQuote: string;
  decisionEvidenceId: string;
  decisionSource?: { system: string; objectId: string };
  reason: string;
}
export interface Followed {
  planQuote: string;
  decisionQuote: string;
  decisionEvidenceId: string;
}
export interface PriorRuling {
  memoryId: string;
  receipt: string;
  verdict: Verdict;
  text: string;
  source: string;
}
export interface Step {
  agent: string;
  action: string;
  detail: string;
}
/** One dated era of a ruling: what the verdict was while a given record stood. */
export interface Era {
  from: string;
  until: string | null;
  verdict: Verdict;
  receipt: string;
  decisionIds: string[];
  sentence: string;
}
export interface Decision {
  planId: string;
  author: string;
  planText: string;
  expected: string;
  verdict: Verdict;
  summary: string;
  receipt: string;
  baselineVerdict: Verdict;
  retrieved: Retrieved[];
  priorRulings: PriorRuling[];
  repeatOf: string | null;
  repeatOfPlan: string | null;
  conflicts: Conflict[];
  followed: Followed[];
  butFor: Pick<ButFor, 'set' | 'without'> | null;
  tokensSent: number;
  tokensStuffed: number;
  mekoTokenSavings?: { tokens_sent: number; tokens_if_raw: number; tokens_saved: number };
  rulingMemoryId: string | null;
  promoted: boolean;
  artifactHash: string;
  latencyMs: number;
  steps: Step[];
  history?: Era[];
}
export interface Replay {
  planId: string;
  matches: boolean;
  receipt: string;
}
export interface Totals {
  decisions: number;
  verdicts: Record<Verdict, number>;
  tokensSent: number;
  tokensStuffed: number;
  reductionPct: number;
  agreeWithBaseline: number;
  contradictionsCleared: number;
  rulingsRemembered: number;
  promoted: number;
  repeatsRecognized: number;
  artifacts: number;
  agents: string[];
  medianLatencyMs: number;
  mekoTokensSaved: number;
}
export interface CourtRun {
  /** When the run was made; `run.ranAt` is the day the record was read as of. */
  madeAt: string;
  vocabulary: 'team' | 'science';
  /** The decisions on record, word for word. */
  record: DecisionOnRecord[];
  run: {
    endpoint: string;
    datapackId: string;
    datapackName: string;
    decisionsOnRecord: number;
    recordManifest: string;
    ranAt: string;
    decisions: Decision[];
  };
  replays: Replay[];
  totals: Totals;
}

export interface RunInfo {
  id: 'team' | 'science';
  label: string;
  blurb: string;
  data: CourtRun;
}

export const RUNS: RunInfo[] = [
  {
    id: 'team',
    label: 'Northwind team decisions',
    blurb: 'Coding agents submit plans against the payments team’s recorded decisions.',
    data: teamRun as unknown as CourtRun,
  },
  {
    id: 'science',
    label: 'Maths and physics',
    blurb: 'Answers about constants and theorems, each held against a dated history of the record.',
    data: scienceRun as unknown as CourtRun,
  },
];

export const VERDICT_WORD: Record<Verdict, string> = {
  STOP: 'Stop',
  REVIEW: 'Review',
  CLEAR: 'Clear',
  UNCHECKED: 'Not checked',
};

/** What each verdict means, in one plain line. */
export const VERDICT_MEANING: Record<Verdict, string> = {
  STOP: 'The plan contradicts a recorded decision. The agent must not go ahead.',
  REVIEW: 'Something on record may conflict. A person decides before the agent goes ahead.',
  CLEAR: 'Every claim was checked against the record and nothing conflicts.',
  UNCHECKED: 'The engine could not check this plan against the record. That is not a pass.',
};

/** The agents of the court itself, as opposed to the coding agents it judges. */
export const COURT_AGENT = /^contextcourt-/;

/** "contextcourt-judge" reads as "Judge". */
export function agentName(agent: string): string {
  const m = agent.match(COURT_AGENT);
  if (!m) return agent;
  const role = agent.slice(m[0].length);
  return role.charAt(0).toUpperCase() + role.slice(1);
}

/** A neutral name for where a decision came from. */
export function sourceName(system: string | undefined): string {
  if (!system) return 'decision record';
  if (system === 'manual') return 'reference record';
  if (system === 'jira') return 'ticket';
  if (system === 'confluence') return 'design doc';
  return 'decision record';
}

export function replayOf(run: CourtRun, planId: string): Replay | undefined {
  return run.replays.find((r) => r.planId === planId);
}

/** 200200 → "200.2k". */
export function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1000).toFixed(1)}k`;
  return n.toLocaleString('en-US');
}

/** "2019-05-20" → "20 May 2019". Dates are read as UTC calendar days. */
export function longDate(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function yearOf(iso: string): number {
  return Number(iso.slice(0, 4));
}

/** Where a run was made, said plainly: the stand-in and a local server are not Meko Cloud. */
export function madeOn(endpoint: string): string {
  if (endpoint === 'in-memory') return 'made on an in-memory stand-in, not Meko';
  return /\/\/(127\.0\.0\.1|localhost)/.test(endpoint) ? 'made on a local Meko server' : 'made on Meko Cloud';
}
