/**
 * Decision trace: answer "why did it do that?" in two minutes.
 *
 * One trace per analysis, extended by every later step on the case: what was
 * retrieved, what was sent and rejected (with relevance and tokens), which
 * precedents were recalled, every candidate pair and the gate that decided it,
 * the verdict, the gaps, and then the proposal, the human decision, the write
 * and the read-back. Steps name their actor kind (engine, agent, human) so a
 * reviewer can see where people were in the loop.
 *
 * Replay: the trace keeps the sanitized evidence snapshot and its digest.
 * `replayTrace` re-runs the real engine on the snapshot and reports whether
 * the snapshot is intact and the verdict is reproduced.
 */
import { analyze, generateCandidates, verifyCandidate } from './contradiction';
import type { ContextGap } from './gaps';
import type { ContextPack } from './contextPack';
import { sha256Hex } from './digest';
import type { Recall } from './memory';
import { normalizeAll } from './normalizer';
import type { ContradictionStatus, EvidenceRecord, Finding, Proposition } from './types';

export type TraceActorKind = 'engine' | 'agent' | 'human' | 'system';
export type TraceStepKind =
  | 'retrieve'
  | 'select'
  | 'recall'
  | 'detect'
  | 'verify'
  | 'verdict'
  | 'gap'
  | 'propose'
  | 'decide'
  | 'execute'
  | 'readback'
  | 'learn'
  | 'replay'
  | 'drift'
  | 'rehear';

export interface TraceStep {
  seq: number;
  at: string;
  actor: string;
  actorKind: TraceActorKind;
  kind: TraceStepKind;
  summary: string;
  refs: string[];
  passed?: boolean;
  tokens?: { inScope: number; sent: number };
}

export interface DecisionTrace {
  traceId: string;
  tenantId: string;
  issueKey: string;
  createdAt: string;
  actor: string;
  verdict: ContradictionStatus;
  steps: TraceStep[];
  snapshot: EvidenceRecord[];
  snapshotDigest: string;
  /** Pairs the verdict rests on, for replay comparison. */
  verdictPairs: string[];
}

export const MAX_TRACED_CANDIDATES = 25;

export function verdictPairs(
  findings: Array<Pick<Finding, 'status' | 'type' | 'supportingEvidenceIds'>>,
): string[] {
  return findings.map((f) => `${f.status}:${f.type}:${[...f.supportingEvidenceIds].sort().join('|')}`).sort();
}

export async function snapshotDigest(evidence: EvidenceRecord[]): Promise<string> {
  return sha256Hex(JSON.stringify(evidence.map((e) => [e.id, e.sourceObjectId, e.extractedText])));
}

export interface BuildTraceInput {
  traceId: string;
  tenantId: string;
  issueKey: string;
  actor: string;
  actorKind?: TraceActorKind;
  now: Date;
  evidence: EvidenceRecord[];
  propositions: Proposition[];
  verdict: ContradictionStatus;
  findings: Finding[];
  pack: ContextPack;
  recalls: Recall[];
  gaps: ContextGap[];
  sources?: { linkedIssues: number; confluencePages: number; skipped: number };
}

export async function buildAnalysisTrace(input: BuildTraceInput): Promise<DecisionTrace> {
  const at = input.now.toISOString();
  const steps: TraceStep[] = [];
  const push = (
    s: Omit<TraceStep, 'seq' | 'at' | 'actor' | 'actorKind'> &
      Partial<Pick<TraceStep, 'actor' | 'actorKind'>>,
  ) =>
    steps.push({
      seq: steps.length + 1,
      at,
      actor: s.actor ?? 'contextcourt-engine',
      actorKind: s.actorKind ?? 'engine',
      ...s,
    });

  const src = input.sources;
  push({
    kind: 'retrieve',
    actor: input.actor,
    actorKind: input.actorKind ?? 'human',
    summary: `Read ${input.evidence.length} record(s) on ${input.issueKey} as ${input.actor}${
      src
        ? ` (${src.linkedIssues} linked issue(s), ${src.confluencePages} Confluence page(s), ${src.skipped} unreadable)`
        : ''
    }.`,
    refs: input.evidence.map((e) => e.id),
  });
  push({
    kind: 'select',
    summary: `Sent ${input.pack.sentCount} of ${input.pack.items.length} record(s): ${input.pack.tokensSent} of ${input.pack.tokensInScope} tokens (${Math.round(input.pack.reduction * 100)}% fewer). Verdict on the pack ${input.pack.verdictPreserved ? 'matches' : 'DIFFERS FROM'} the full context.`,
    refs: input.pack.items.filter((i) => i.decision === 'rejected').map((i) => i.evidenceId),
    tokens: { inScope: input.pack.tokensInScope, sent: input.pack.tokensSent },
    passed: input.pack.verdictPreserved,
  });
  push({
    kind: 'detect',
    summary: `Normalized ${input.propositions.length} claim(s) into propositions.`,
    refs: input.propositions.map((p) => p.evidenceId),
  });

  const byId = new Map(input.evidence.map((e) => [e.id, e]));
  const candidates = generateCandidates(input.propositions).slice(0, MAX_TRACED_CANDIDATES);
  for (const c of candidates) {
    const v = verifyCandidate(c.a, c.b, byId);
    const failed = v.steps.find((s) => !s.passed);
    push({
      kind: 'verify',
      summary: failed
        ? `${c.type.replace(/_/g, ' ')}: "${c.a.originalText}" vs "${c.b.originalText}" → ${v.status} at ${failed.step} (${failed.detail}).`
        : `${(v.reclassifiedAs ?? c.type).replace(/_/g, ' ')}: "${c.a.originalText}" vs "${c.b.originalText}" passed all ${v.steps.length} gates → ${v.status}.`,
      refs: [c.a.evidenceId, c.b.evidenceId],
      passed: !failed,
    });
  }

  for (const r of input.recalls) {
    push({
      kind: 'recall',
      summary: `Recalled ${r.precedentId} from ${r.issueKey} (${Math.round(r.similarity * 100)}% similar, ${r.outcome.replace(/_/g, ' ')}, decided by ${r.decidedBy}). Memory annotates; it did not change the verdict.`,
      refs: [r.findingId, r.precedentId],
    });
  }
  for (const g of input.gaps) {
    push({ kind: 'gap', summary: `${g.detail} ${g.suggestion}`, refs: g.evidenceId ? [g.evidenceId] : [] });
  }
  push({
    kind: 'verdict',
    summary: `Verdict ${input.verdict} with ${input.findings.length} finding(s).`,
    refs: input.findings.map((f) => f.findingId),
  });

  return {
    traceId: input.traceId,
    tenantId: input.tenantId,
    issueKey: input.issueKey,
    createdAt: at,
    actor: input.actor,
    verdict: input.verdict,
    steps,
    snapshot: input.evidence,
    snapshotDigest: await snapshotDigest(input.evidence),
    verdictPairs: verdictPairs(input.findings),
  };
}

/** Append a later step (proposal, decision, write, read-back, learning). Pure. */
export function appendTraceStep(trace: DecisionTrace, step: Omit<TraceStep, 'seq'>): DecisionTrace {
  return { ...trace, steps: [...trace.steps, { ...step, seq: trace.steps.length + 1 }] };
}

export interface ReplayResult {
  snapshotIntact: boolean;
  status: ContradictionStatus;
  reproduced: boolean;
  findingCount: number;
}

/** Re-run the real engine on the stored snapshot. Deterministic. */
export async function replayTrace(trace: DecisionTrace): Promise<ReplayResult> {
  const intact = (await snapshotDigest(trace.snapshot)) === trace.snapshotDigest;
  const result = analyze({
    tenantId: trace.tenantId,
    evidence: trace.snapshot,
    propositions: normalizeAll(trace.snapshot),
    affectedWork: [{ type: 'jira_issue', key: trace.issueKey }],
  });
  const reproduced =
    intact &&
    result.status === trace.verdict &&
    JSON.stringify(verdictPairs(result.findings)) === JSON.stringify(trace.verdictPairs);
  return { snapshotIntact: intact, status: result.status, reproduced, findingCount: result.findings.length };
}

/** Plain-language "why" for the trace, built only from its steps. */
export function explainTrace(trace: DecisionTrace): string {
  const verified = trace.steps.filter((s) => s.kind === 'verify' && s.passed).length;
  const refused = trace.steps.filter((s) => s.kind === 'verify' && s.passed === false).length;
  const select = trace.steps.find((s) => s.kind === 'select');
  const recalls = trace.steps.filter((s) => s.kind === 'recall').length;
  const gaps = trace.steps.filter((s) => s.kind === 'gap').length;
  const humans = trace.steps.filter((s) => s.actorKind === 'human' && s.kind === 'decide');
  const parts = [
    `${trace.issueKey}: ${trace.verdict.replace(/_/g, ' ').toLowerCase()}.`,
    `${verified} pair(s) passed every gate${refused ? `, ${refused} were held back by a gate` : ''}.`,
  ];
  if (select?.tokens)
    parts.push(`It weighed ${select.tokens.sent} of ${select.tokens.inScope} tokens of context.`);
  if (recalls) parts.push(`${recalls} precedent(s) recalled from memory.`);
  if (gaps) parts.push(`${gaps} gap(s) reported.`);
  if (humans.length) parts.push(`Decided by ${humans.map((h) => h.actor).join(', ')}.`);
  return parts.join(' ');
}
