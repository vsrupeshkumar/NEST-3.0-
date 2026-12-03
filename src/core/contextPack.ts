/**
 * Context pack: the relevant slice of an issue's context, scored and budgeted.
 *
 * An issue's full context (description, every comment, the parent epic,
 * linked issues, linked Confluence pages) is what is "in scope". Most of it
 * carries no claim the engine can weigh: acknowledgements, logs, status
 * chatter. The context pack scores every evidence record for relevance,
 * sends the relevant slice (to the Rovo agent, the UI and the decision trace)
 * and records what it rejected and why.
 *
 * Quality is guarded, not assumed: `verdictPreserved` re-runs the real engine
 * on the pack alone and compares it with the full-context verdict. The pack
 * is a view for consumers; the verdict itself is always computed on the full
 * permitted evidence.
 */
import { analyze, generateCandidates } from './contradiction';
import { normalizeAll } from './normalizer';
import type { ContradictionStatus, EvidenceRecord, Finding, Proposition } from './types';

/** Rough token estimate (≈ 4 characters per token for English text). */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export type ContextRole = 'finding' | 'pairable-claim' | 'claim' | 'related' | 'noise';

export interface ContextItem {
  evidenceId: string;
  sourceSystem: EvidenceRecord['sourceSystem'];
  sourceObjectId: string;
  tokens: number;
  /** 0..1 — how much this record can matter to the verdict. */
  relevance: number;
  role: ContextRole;
  decision: 'sent' | 'rejected';
  reason: string;
}

export interface ContextPack {
  items: ContextItem[];
  tokensInScope: number;
  tokensSent: number;
  /** 1 − sent / inScope, in 0..1. */
  reduction: number;
  sentCount: number;
  rejectedCount: number;
  budgetTokens: number;
  /** The engine reaches the same verdict on the pack as on the full context. */
  verdictPreserved: boolean;
}

/** Relevance at or above this is sent when the budget allows. */
export const RELEVANCE_THRESHOLD = 0.4;
export const DEFAULT_BUDGET_TOKENS = 2000;

const STOP = new Set(
  'a an the this that these those is are was were be been being of to in on for from by with and or not no do does did it its as at per our we you they he she i so if then than there here have has had will would should can could may might must'.split(
    ' ',
  ),
);

/** Lower-case content words, numbers normalized ("$10,000" → "10000"). */
export function contentTokens(text: string): string[] {
  return (
    text
      .toLowerCase()
      .replace(/[$,]/g, '')
      .match(/[a-z0-9@][a-z0-9@'-]*/g) ?? []
  )
    .map((t) => t.replace(/'s$/, ''))
    .filter((t) => t.length > 1 && !STOP.has(t));
}

export function jaccard(a: Iterable<string>, b: Iterable<string>): number {
  const A = new Set(a);
  const B = new Set(b);
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter += 1;
  return inter / (A.size + B.size - inter);
}

export interface BuildContextPackInput {
  evidence: EvidenceRecord[];
  propositions: Proposition[];
  findings: Finding[];
  /** Status the engine reached on the full context. */
  fullStatus: ContradictionStatus;
  budgetTokens?: number;
  tenantId?: string;
}

function pairKeys(findings: Array<Pick<Finding, 'supportingEvidenceIds' | 'status' | 'type'>>): string[] {
  return findings.map((f) => `${f.status}:${f.type}:${[...f.supportingEvidenceIds].sort().join('|')}`).sort();
}

export function buildContextPack(input: BuildContextPackInput): ContextPack {
  const budget = input.budgetTokens ?? DEFAULT_BUDGET_TOKENS;
  const inFinding = new Set(input.findings.flatMap((f) => f.supportingEvidenceIds));
  const candidateIds = new Set(
    generateCandidates(input.propositions).flatMap((c) => [c.a.evidenceId, c.b.evidenceId]),
  );
  const claimsByEvidence = new Map<string, Proposition[]>();
  for (const p of input.propositions) {
    claimsByEvidence.set(p.evidenceId, [...(claimsByEvidence.get(p.evidenceId) ?? []), p]);
  }
  // Vocabulary of everything that is a claim — used to score claim-free text.
  const claimVocabulary = contentTokens(input.propositions.map((p) => p.originalText).join(' '));

  const scored = input.evidence.map((e) => {
    const tokens = estimateTokens(e.extractedText);
    const claims = claimsByEvidence.get(e.id) ?? [];
    let role: ContextRole;
    let relevance: number;
    if (inFinding.has(e.id)) {
      role = 'finding';
      relevance = 1;
    } else if (candidateIds.has(e.id)) {
      role = 'pairable-claim';
      relevance = 0.8;
    } else if (claims.length > 0) {
      role = 'claim';
      relevance = 0.6;
    } else {
      const overlap = jaccard(contentTokens(e.extractedText), claimVocabulary);
      relevance = Math.round(Math.min(0.35, overlap) * 100) / 100;
      role = relevance >= 0.1 ? 'related' : 'noise';
    }
    return { e, tokens, role, relevance };
  });

  // Highest relevance first; ties keep source order (deterministic).
  const order = scored
    .map((s, i) => ({ s, i }))
    .sort((x, y) => y.s.relevance - x.s.relevance || x.i - y.i)
    .map(({ s }) => s);

  let sentTokens = 0;
  const decided = new Map<string, Pick<ContextItem, 'decision' | 'reason'>>();
  for (const s of order) {
    const pinned = s.role === 'finding';
    if (pinned) {
      sentTokens += s.tokens;
      decided.set(s.e.id, { decision: 'sent', reason: 'cited by a finding' });
    } else if (s.relevance < RELEVANCE_THRESHOLD) {
      decided.set(s.e.id, {
        decision: 'rejected',
        reason: s.role === 'noise' ? 'no claim and no shared terms' : 'no claim the engine can weigh',
      });
    } else if (sentTokens + s.tokens > budget) {
      decided.set(s.e.id, { decision: 'rejected', reason: 'over the token budget' });
    } else {
      sentTokens += s.tokens;
      decided.set(s.e.id, {
        decision: 'sent',
        reason: s.role === 'pairable-claim' ? 'claim on a shared subject' : 'explicit claim',
      });
    }
  }

  // The engine needs two sources to weigh anything: keep the best second one.
  const sentNow = () => [...decided.values()].filter((d) => d.decision === 'sent').length;
  if (input.evidence.length >= 2 && sentNow() < 2) {
    for (const s of order) {
      if (sentNow() >= 2) break;
      if (decided.get(s.e.id)?.decision === 'rejected') {
        sentTokens += s.tokens;
        decided.set(s.e.id, { decision: 'sent', reason: 'second source the engine needs' });
      }
    }
  }

  const items: ContextItem[] = scored.map((s) => ({
    evidenceId: s.e.id,
    sourceSystem: s.e.sourceSystem,
    sourceObjectId: s.e.sourceObjectId,
    tokens: s.tokens,
    relevance: s.relevance,
    role: s.role,
    ...decided.get(s.e.id)!,
  }));
  const tokensInScope = scored.reduce((n, s) => n + s.tokens, 0);
  const sent = new Set(items.filter((i) => i.decision === 'sent').map((i) => i.evidenceId));

  // Guard: the same verdict on the pack alone.
  const packEvidence = input.evidence.filter((e) => sent.has(e.id));
  const packResult = analyze({
    tenantId: input.tenantId ?? input.evidence[0]?.tenantId ?? 'unknown',
    evidence: packEvidence,
    propositions: normalizeAll(packEvidence),
    affectedWork: [],
  });
  const verdictPreserved =
    packResult.status === input.fullStatus &&
    JSON.stringify(pairKeys(packResult.findings)) === JSON.stringify(pairKeys(input.findings));

  return {
    items,
    tokensInScope,
    tokensSent: sentTokens,
    reduction: tokensInScope === 0 ? 0 : Math.max(0, 1 - sentTokens / tokensInScope),
    sentCount: sent.size,
    rejectedCount: items.length - sent.size,
    budgetTokens: budget,
    verdictPreserved,
  };
}
