/**
 * Precedent memory: never solve the same drift twice.
 *
 * When a person decides a remediation (approve → execute → read-back, or
 * reject with a rationale), the outcome is learned as a precedent: which
 * kind of drift, about what, how it was resolved, who decided, and whether
 * the fix was verified. The next analysis — by any user, the Custom UI or
 * the Rovo agent — recalls matching precedents and can reuse the fix.
 *
 * Governance:
 *  - Scope is private → shared. A precedent is shared tenant-wide only when a
 *    person other than the drafter decided it AND (for fixes) the read-back
 *    verified it landed. Otherwise only its learner can recall it.
 *  - Memory annotates; it never changes a verdict. Recall runs after the
 *    engine has decided and does not touch findings.
 *  - Every precedent is tenant-scoped and cites the issue, proposal and
 *    outcome it was learned from.
 */
import { contentTokens, jaccard } from './contextPack';
import type { DetectionType, Finding, RemediationProposal } from './types';

export type PrecedentOutcome = 'fixed_verified' | 'fixed_unverified' | 'rejected_by_reviewer';

export interface Precedent {
  id: string;
  tenantId: string;
  detectionType: DetectionType;
  /** Content words of both claims — the recall key. */
  terms: string[];
  claims: [string, string];
  issueKey: string;
  remedy: { operation: string; expectedChange: string } | null;
  outcome: PrecedentOutcome;
  rationale: string | null;
  draftedBy: string;
  decidedBy: string;
  scope: 'private' | 'shared';
  learnedAt: string;
  sourceProposalId: string;
  recalls: number;
  lastRecalledAt: string | null;
}

export interface LearnInput {
  proposal: RemediationProposal;
  finding: Finding;
  outcome: PrecedentOutcome;
  decidedBy: string;
  now: Date;
}

/** Terms are the claims' content words, minus the subject-free filler. */
export function precedentTerms(claims: string[]): string[] {
  return Array.from(new Set(contentTokens(claims.join(' ')))).sort();
}

export function learnPrecedent(input: LearnInput): Precedent {
  const { proposal, finding, outcome, decidedBy, now } = input;
  const claims = finding.competingClaims.map((c) => c.statement);
  const independent = decidedBy !== proposal.actor;
  const shared = independent && outcome !== 'fixed_unverified';
  return {
    id: `prec_${proposal.id.replace(/^prop_/, '')}`,
    tenantId: proposal.tenantId,
    detectionType: finding.type,
    terms: precedentTerms(claims),
    claims: [claims[0] ?? '', claims[1] ?? ''],
    issueKey: proposal.target,
    remedy:
      outcome === 'rejected_by_reviewer'
        ? null
        : { operation: proposal.operation, expectedChange: proposal.expectedChange },
    outcome,
    rationale: proposal.decisionRationale ?? null,
    draftedBy: proposal.actor,
    decidedBy,
    scope: shared ? 'shared' : 'private',
    learnedAt: now.toISOString(),
    sourceProposalId: proposal.id,
    recalls: 0,
    lastRecalledAt: null,
  };
}

/** A precedent is visible to the viewer when shared, or when the viewer learned it. */
export function visibleTo(p: Precedent, viewerId: string): boolean {
  return p.scope === 'shared' || p.decidedBy === viewerId || p.draftedBy === viewerId;
}

export interface Recall {
  findingId: string;
  precedentId: string;
  /** 0..1 — term overlap, with a bonus for the same detection type. */
  similarity: number;
  issueKey: string;
  outcome: PrecedentOutcome;
  remedy: Precedent['remedy'];
  rationale: string | null;
  decidedBy: string;
  learnedAt: string;
  scope: Precedent['scope'];
}

export const RECALL_THRESHOLD = 0.45;

export function similarity(terms: string[], type: DetectionType, p: Precedent): number {
  const overlap = jaccard(terms, p.terms);
  const score = 0.7 * overlap + (p.detectionType === type ? 0.3 : 0);
  return Math.round(score * 100) / 100;
}

/**
 * Recall precedents for each finding. Pure: findings are not modified, so a
 * verdict is identical with or without memory.
 */
export function recallPrecedents(
  findings: ReadonlyArray<Finding>,
  precedents: ReadonlyArray<Precedent>,
  viewerId: string,
  limitPerFinding = 3,
  /** The issue being analyzed: its own precedents are history, not reuse. */
  excludeIssueKey?: string,
): Recall[] {
  const out: Recall[] = [];
  for (const f of findings) {
    const terms = precedentTerms(f.competingClaims.map((c) => c.statement));
    const matches = precedents
      .filter((p) => visibleTo(p, viewerId) && p.issueKey !== excludeIssueKey)
      .map((p) => ({ p, s: similarity(terms, f.type, p) }))
      .filter(({ s }) => s >= RECALL_THRESHOLD)
      .sort((a, b) => b.s - a.s || b.p.learnedAt.localeCompare(a.p.learnedAt))
      .slice(0, limitPerFinding);
    for (const { p, s } of matches) {
      out.push({
        findingId: f.findingId,
        precedentId: p.id,
        similarity: s,
        issueKey: p.issueKey,
        outcome: p.outcome,
        remedy: p.remedy,
        rationale: p.rationale,
        decidedBy: p.decidedBy,
        learnedAt: p.learnedAt,
        scope: p.scope,
      });
    }
  }
  return out;
}

/** The fix to suggest for a finding: the best verified fix, if any was recalled. */
export function suggestedRemedy(recalls: Recall[], findingId: string): Recall | null {
  return (
    recalls
      .filter((r) => r.findingId === findingId && r.outcome === 'fixed_verified' && r.remedy)
      .sort((a, b) => b.similarity - a.similarity)[0] ?? null
  );
}

export interface MemoryHit {
  precedent: Precedent;
  relevance: number;
  matchedTerms: string[];
}

export interface MemorySearchResult {
  query: string;
  hits: MemoryHit[];
  /** Set when nothing relevant is remembered — the gap to close. */
  gap: string | null;
}

/**
 * Context search over memory: "has anyone resolved X before?". Scores each
 * visible precedent by query-term coverage (how much of the query it
 * answers), with a small boost for verified fixes.
 */
export function searchMemory(
  query: string,
  precedents: ReadonlyArray<Precedent>,
  viewerId: string,
  limit = 5,
): MemorySearchResult {
  const q = Array.from(new Set(contentTokens(query)));
  if (q.length === 0) return { query, hits: [], gap: 'Ask about a decision, a rule or an issue key.' };
  const hits = precedents
    .filter((p) => visibleTo(p, viewerId))
    .map((p) => {
      const haystack = new Set([
        ...p.terms,
        ...contentTokens(`${p.issueKey} ${p.detectionType.replace(/_/g, ' ')} ${p.rationale ?? ''}`),
      ]);
      const matchedTerms = q.filter((t) => haystack.has(t));
      const coverage = matchedTerms.length / q.length;
      const boost = p.outcome === 'fixed_verified' ? 0.1 : 0;
      return { precedent: p, matchedTerms, relevance: Math.round(Math.min(1, coverage + boost) * 100) / 100 };
    })
    .filter((h) => h.matchedTerms.length > 0)
    .sort((a, b) => b.relevance - a.relevance || b.precedent.learnedAt.localeCompare(a.precedent.learnedAt))
    .slice(0, limit);
  return {
    query,
    hits,
    gap: hits.length === 0 ? `Nothing remembered about "${query}" yet. Resolve a case to teach it.` : null,
  };
}

/** Outcome of an executed proposal, from its read-back verification. */
export function outcomeFromVerification(
  verification: RemediationProposal['verification'] | null | undefined,
): PrecedentOutcome {
  return verification?.outcome === 'VERIFIED' ? 'fixed_verified' : 'fixed_unverified';
}
