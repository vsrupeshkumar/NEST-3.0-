/**
 * The recorded refund incident, read from the file the run wrote
 * (`npm run demo:judge`). Nothing is edited: what the page adds is words around
 * it, and every one of those is worked out from the record.
 */
import recorded from '../../../docs/contextcon/incident.json';
import type { PatchView } from '../../meko/patch';
import type { Effect, Rests } from '../../meko/impact';
import type { Verdict } from './runs';

export interface Ruling {
  verdict: Verdict;
  receipt: string;
  planId: string;
  repeatOf: string | null;
  conflicts: Array<{
    planQuote: string;
    decisionQuote: string;
    decisionEvidenceId: string;
    reason: string;
  }>;
  followed: Array<{ planQuote: string; decisionQuote: string; decisionEvidenceId: string }>;
  retrieval: { returned: string[]; whole: Verdict; rescued: string[]; needed: boolean };
}
export interface Impacted {
  effect: Effect;
  from: Verdict;
  to: Verdict;
  oldReceipt: string;
  receipt: string;
  before: Rests[];
  after: Rests[];
}
export interface IncidentCase {
  id: string;
  title: string;
  author: string;
  plan: string;
  ruling: Ruling;
  /** What the policy change did to it. Null for a plan checked after the change, or one nothing changed for. */
  impact: Impacted | null;
  /** Whether it was first checked before the change. */
  past: boolean;
}
interface OnFile {
  planId: string;
  receipt: string;
  asOf: string | null;
  reproduced: boolean | null;
  resumedFrom: string | null;
  support: { enough: string[]; needed: string[]; proof: string; checks: number } | null;
  way: {
    plan: string | null;
    verdict: Verdict | null;
    swaps: Array<{ planQuote: string; revised?: string }>;
  } | null;
}
export interface Patch {
  name: string;
  source: string;
  evidence: {
    source: string;
    contract: string;
    decision: string;
    status: string;
    rows: Array<{ cents: number; environment: string; expect: boolean; got: unknown; pass: boolean }>;
  };
  view: PatchView;
}
interface Raw {
  server: { kind: string };
  ranAt: string;
  before: string;
  after: string;
  cases: Array<Omit<IncidentCase, 'past'>>;
  afterCases: Array<Omit<IncidentCase, 'past' | 'impact'>>;
  changes: Array<{ kind: string; id: string; text: string; why: string; versions: number[]; tried: number }>;
  reviewer: {
    record: { number: number; hash: string; inForce: Array<{ id: string; text: string; source: string }> };
    cases: OnFile[];
  };
  missing: { outcome: Array<{ outcome: string; findings: string[] }> };
  patches: Patch[];
  recovery: { callsPerCheck: number; kills: unknown[]; race: { left: { rulings: number } } };
  expected: { total: number; failed: unknown[] };
}
export const INCIDENT = recorded as unknown as Raw;
export const CASES: IncidentCase[] = [
  ...INCIDENT.cases.map((c) => ({ ...c, past: true })),
  ...INCIDENT.afterCases.map((c) => ({ ...c, impact: null, past: false })),
];
export const caseOf = (id: string | undefined): IncidentCase | undefined => CASES.find((c) => c.id === id);
export const onFile = (receipt: string): OnFile | undefined =>
  INCIDENT.reviewer.cases.find((c) => c.receipt === receipt);
export const patchOf = (name: string): Patch => INCIDENT.patches.find((p) => p.name === name)!;
/** The verdict as the record stands after the change. */
export const verdictNow = (c: IncidentCase): Verdict => c.impact?.to ?? c.ruling.verdict;

export const MODE = `Recorded on a ${INCIDENT.server.kind}`.replace('Recorded on a Meko', 'Recorded on Meko');

/** One case as a file to keep: the words, the sources and the receipts, and nothing about the machine it ran on. */
export function exportCase(c: IncidentCase): string {
  const file = onFile(c.ruling.receipt);
  return JSON.stringify(
    {
      case: c.id,
      recorded: { on: INCIDENT.server.kind, at: INCIDENT.ranAt },
      plan: c.plan,
      proposedBy: c.author,
      ruling: {
        verdict: c.ruling.verdict,
        receipt: c.ruling.receipt,
        conflicts: c.ruling.conflicts,
        followed: c.ruling.followed,
      },
      afterTheChange: c.impact,
      reproducedByACleanProcess: file?.reproduced ?? null,
    },
    null,
    2,
  );
}
