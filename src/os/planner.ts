/**
 * INTENT → PLAN.
 *
 * Intents are validated data. They come from the UI, from a Rovo action (which
 * passes structured fields) or from a sentence parsed here. The parser is
 * deliberately small and deterministic: it recognizes what the loop can do
 * and says so when it cannot, instead of guessing.
 *
 * Plans come from versioned templates. They are procedural memory: each
 * template's runs and outcomes are counted per tenant, so the reader sees how
 * often this workflow has succeeded before. A plan is fixed at the start of a
 * run; no step's output can add, remove or reorder steps.
 */
import { z } from 'zod';

export const intentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('investigate'), issueKey: z.string().regex(/^[A-Z][A-Z0-9]{0,9}-\d{1,7}$/) }),
  z.object({
    kind: z.literal('history'),
    subject: z.string().min(2).max(120),
    at: z.string().datetime().optional(),
  }),
  z.object({ kind: z.literal('health') }),
  z.object({ kind: z.literal('repair') }),
]);
export type Intent = z.infer<typeof intentSchema>;

export interface ParsedIntent {
  intent: Intent | null;
  interpretation: string;
  suggestions: string[];
}

const SUGGESTIONS = [
  'investigate PAY-142',
  'what did we know about high-value transfers on 2026-11-20',
  'health check',
  'repair the record',
];

/** Read a sentence into an intent, or explain why not. */
export function parseIntent(text: string): ParsedIntent {
  const t = text.trim();
  const key = /\b([A-Z][A-Z0-9]{0,9}-\d{1,7})\b/.exec(t.toUpperCase())?.[1];
  const date = /\b(\d{4}-\d{2}-\d{2})\b/.exec(t)?.[1];
  const lower = t.toLowerCase();
  if (/\b(health|status|monitor|debt)\b/.test(lower) && !key)
    return {
      intent: { kind: 'health' },
      interpretation: 'Check the health of decisions, flags and audit.',
      suggestions: [],
    };
  if (/\b(repair|fix the record|make (it|the record) consistent|cheapest fix)\b/.test(lower) && !key)
    return {
      intent: { kind: 'repair' },
      interpretation: 'Find the cheapest set of statements to correct.',
      suggestions: [],
    };
  const hist =
    /\b(?:history of|what (?:did we know|was true) about|timeline (?:of|for)|as of)\s+(.+?)(?:\s+(?:on|at|as of)\s+\d{4}-\d{2}-\d{2})?\s*\??$/i.exec(
      t,
    );
  if (hist && !key) {
    const subject = hist[1]!.replace(/\b(on|at|as of)\s+\d{4}-\d{2}-\d{2}\b/i, '').trim();
    if (subject.length >= 2)
      return {
        intent: {
          kind: 'history',
          subject,
          ...(date ? { at: new Date(`${date}T23:59:59Z`).toISOString() } : {}),
        },
        interpretation: date
          ? `What held about "${subject}" at the end of ${date}.`
          : `The full timeline of "${subject}".`,
        suggestions: [],
      };
  }
  if (key)
    return {
      intent: { kind: 'investigate', issueKey: key },
      interpretation: `Investigate ${key}: read it, verify, plan the cheapest repair, and draft it for approval.`,
      suggestions: [],
    };
  return {
    intent: null,
    interpretation:
      'Not understood. The loop can investigate an issue, show a subject’s history, check health or plan a repair.',
    suggestions: SUGGESTIONS,
  };
}

/** `$s1.caseId` → output field of step s1. Only plain dotted paths. */
export type Ref = `$${string}`;

export interface PlanStep {
  id: string;
  skill: string;
  input: Record<string, unknown>;
  dependsOn: string[];
  /** If an input reference is missing (nothing to do), skip instead of fail. */
  skipIfMissing?: boolean;
}

export interface Plan {
  template: string;
  steps: PlanStep[];
}

export function planFor(intent: Intent): Plan {
  switch (intent.kind) {
    case 'investigate':
      return {
        template: 'investigate@1',
        steps: [
          { id: 'policy', skill: 'policy.review_plan', input: {}, dependsOn: [] },
          {
            id: 'analyze',
            skill: 'research.analyze_issue',
            input: { issueKey: intent.issueKey },
            dependsOn: ['policy'],
          },
          {
            id: 'context',
            skill: 'data.graph_context',
            input: { issueKey: intent.issueKey },
            dependsOn: ['analyze'],
          },
          {
            id: 'quality',
            skill: 'data.source_quality',
            input: { stats: '$analyze.quality' },
            dependsOn: ['analyze'],
          },
          {
            id: 'certify',
            skill: 'verify.certificates',
            input: { findingIds: '$analyze.verifiedFindingIds' },
            dependsOn: ['analyze'],
          },
          {
            id: 'repair',
            skill: 'optimize.repair_plan',
            input: { findingIds: '$analyze.verifiedFindingIds', caseId: '$analyze.caseId' },
            dependsOn: ['analyze'],
          },
          {
            id: 'draft',
            skill: 'exec.draft_remediation',
            input: { caseId: '$repair.target.caseId', findingId: '$repair.target.findingId' },
            dependsOn: ['certify', 'repair', 'quality'],
            skipIfMissing: true,
          },
          {
            id: 'confirm',
            skill: 'verify.draft_exists',
            input: { proposalId: '$draft.proposalId' },
            dependsOn: ['draft'],
            skipIfMissing: true,
          },
        ],
      };
    case 'history':
      return {
        template: 'history@1',
        steps: [
          {
            id: 'context',
            skill: 'data.graph_context',
            input: { text: intent.subject, ...(intent.at ? { at: intent.at } : {}) },
            dependsOn: [],
          },
        ],
      };
    case 'health':
      return {
        template: 'health@1',
        steps: [
          { id: 'health', skill: 'monitor.health', input: {}, dependsOn: [] },
          { id: 'audit', skill: 'verify.audit_chain', input: {}, dependsOn: [] },
        ],
      };
    case 'repair':
      return {
        template: 'repair@1',
        steps: [{ id: 'repair', skill: 'optimize.repair_plan', input: {}, dependsOn: [] }],
      };
  }
}
