/**
 * Collective memory service: the one place the resolvers, Rovo actions and
 * the Jira comment trigger use to remember, recall, trace and replay.
 *
 * Storage is injected (Forge KVS in production, a fake in tests). Nothing
 * here can change a verdict: it runs after the engine and only annotates,
 * records and explains.
 */
import { buildContextPack, type ContextPack } from '../core/contextPack';
import { detectGaps, type ContextGap } from '../core/gaps';
import {
  learnPrecedent,
  outcomeFromVerification,
  recallPrecedents,
  searchMemory,
  type Precedent,
  type PrecedentOutcome,
  type Recall,
} from '../core/memory';
import {
  appendTraceStep,
  buildAnalysisTrace,
  explainTrace,
  replayTrace,
  type DecisionTrace,
  type TraceActorKind,
  type TraceStepKind,
} from '../core/trace';
import type {
  ContradictionStatus,
  EvidenceRecord,
  Finding,
  Proposition,
  RemediationProposal,
} from '../core/types';
import type { KvsLike } from '../storage/caseStore';
import { KvsMemoryRepository, type MemoryStats } from '../storage/memoryStore';

export interface AnalysisMemoryInput {
  tenantId: string;
  userId: string;
  actorKind?: TraceActorKind;
  issueKey: string;
  evidence: EvidenceRecord[];
  propositions: Proposition[];
  status: ContradictionStatus;
  findings: Finding[];
  sourceTitles?: string[];
  skipped?: Array<{ source: string; id: string; reason: string }>;
  sources?: { linkedIssues: number; confluencePages: number; skipped: number };
  now?: Date;
}

export interface AnalysisMemory {
  pack: ContextPack;
  gaps: ContextGap[];
  recalls: Recall[];
  traceId: string;
  why: string;
  stats: MemoryStats;
}

let traceCounter = 0;
function traceIdFor(issueKey: string, now: Date): string {
  traceCounter = (traceCounter + 1) % 1296;
  return `tr_${issueKey.replace(/[^A-Za-z0-9]/g, '')}_${now.getTime().toString(36)}${traceCounter.toString(36)}`;
}

export class MemoryService {
  readonly repo: KvsMemoryRepository;
  constructor(kvs: KvsLike) {
    this.repo = new KvsMemoryRepository(kvs);
  }

  /** After an analysis: select context, report gaps, recall precedents, write the trace. */
  async afterAnalysis(input: AnalysisMemoryInput): Promise<AnalysisMemory> {
    const now = input.now ?? new Date();
    const pack = buildContextPack({
      evidence: input.evidence,
      propositions: input.propositions,
      findings: input.findings,
      fullStatus: input.status,
      tenantId: input.tenantId,
    });
    const gaps = detectGaps({
      evidence: input.evidence,
      findings: input.findings,
      sourceTitles: input.sourceTitles,
      skipped: input.skipped,
    });
    const precedents = await this.repo.listPrecedents(input.tenantId);
    const recalls = recallPrecedents(input.findings, precedents, input.userId, 3, input.issueKey);
    if (recalls.length)
      await this.repo.markRecalled(
        input.tenantId,
        recalls.map((r) => r.precedentId),
        now.toISOString(),
      );

    const trace = await buildAnalysisTrace({
      traceId: traceIdFor(input.issueKey, now),
      tenantId: input.tenantId,
      issueKey: input.issueKey,
      actor: input.userId,
      actorKind: input.actorKind ?? 'human',
      now,
      evidence: input.evidence,
      propositions: input.propositions,
      verdict: input.status,
      findings: input.findings,
      pack,
      recalls,
      gaps,
      sources: input.sources,
    });
    await this.repo.putTrace(trace);
    await this.repo.clearDrift(input.tenantId, input.issueKey);
    const stats = await this.repo.addStats(input.tenantId, {
      tokensInScope: pack.tokensInScope,
      tokensSent: pack.tokensSent,
      recalls: recalls.length,
      gaps: gaps.length,
    });
    return { pack, gaps, recalls, traceId: trace.traceId, why: explainTrace(trace), stats };
  }

  /** Append a later step (proposal, decision, execution, read-back) to the issue's latest trace. */
  async traceStep(
    tenantId: string,
    issueKey: string,
    step: {
      actor: string;
      actorKind: TraceActorKind;
      kind: TraceStepKind;
      summary: string;
      refs: string[];
      passed?: boolean;
    },
    now = new Date(),
  ): Promise<void> {
    const trace = await this.repo.latestTrace(tenantId, issueKey);
    if (!trace) return;
    await this.repo.putTrace(appendTraceStep(trace, { ...step, at: now.toISOString() }));
  }

  /** Learn from a human outcome. Returns the stored precedent. */
  async learn(
    tenantId: string,
    proposal: RemediationProposal,
    finding: Finding | null,
    outcome: PrecedentOutcome,
    decidedBy: string,
    now = new Date(),
  ): Promise<Precedent | null> {
    if (!finding || finding.tenantId !== tenantId || proposal.tenantId !== tenantId) return null;
    const precedent = learnPrecedent({ proposal, finding, outcome, decidedBy, now });
    await this.repo.putPrecedent(precedent);
    await this.traceStep(
      tenantId,
      proposal.target,
      {
        actor: 'contextcourt-memory',
        actorKind: 'system',
        kind: 'learn',
        summary: `Learned ${precedent.id} (${outcome.replace(/_/g, ' ')}), ${precedent.scope === 'shared' ? 'shared with the team' : 'kept private until verified'}.`,
        refs: [precedent.id, proposal.id],
      },
      now,
    );
    return precedent;
  }

  async learnFromExecution(
    tenantId: string,
    proposal: RemediationProposal,
    finding: Finding | null,
    executor: string,
  ) {
    return this.learn(tenantId, proposal, finding, outcomeFromVerification(proposal.verification), executor);
  }

  async search(tenantId: string, viewerId: string, query: string) {
    return searchMemory(query, await this.repo.listPrecedents(tenantId), viewerId);
  }

  async overview(tenantId: string, viewerId: string) {
    const precedents = await this.repo.listPrecedents(tenantId);
    const visible = precedents.filter(
      (p) => p.scope === 'shared' || p.decidedBy === viewerId || p.draftedBy === viewerId,
    );
    return {
      stats: await this.repo.stats(tenantId),
      shared: precedents.filter((p) => p.scope === 'shared').length,
      private: visible.filter((p) => p.scope === 'private').length,
      precedents: visible.sort((a, b) => b.learnedAt.localeCompare(a.learnedAt)).slice(0, 50),
      drift: await this.repo.listDrift(tenantId),
    };
  }

  async trace(tenantId: string, ref: { issueKey?: string; traceId?: string }) {
    const trace = ref.traceId
      ? await this.repo.getTrace(tenantId, ref.traceId)
      : ref.issueKey
        ? await this.repo.latestTrace(tenantId, ref.issueKey)
        : null;
    if (!trace) return null;
    const drift = await this.repo.getDrift(tenantId, trace.issueKey);
    return { trace: publicTrace(trace), why: explainTrace(trace), drift };
  }

  /**
   * The latest full trace for an issue, snapshot included, with its drift
   * mark. Server-side only: the Context Passport builds from it and filters
   * the snapshot before anything leaves.
   */
  async passportInputs(tenantId: string, issueKey: string) {
    const trace = await this.repo.latestTrace(tenantId, issueKey);
    if (!trace) return null;
    const drift = await this.repo.getDrift(tenantId, trace.issueKey);
    return { trace, drift: drift ? { changedAt: drift.changedAt, event: drift.event } : null };
  }

  async replay(tenantId: string, ref: { issueKey?: string; traceId?: string }, actor: string) {
    const trace = ref.traceId
      ? await this.repo.getTrace(tenantId, ref.traceId)
      : ref.issueKey
        ? await this.repo.latestTrace(tenantId, ref.issueKey)
        : null;
    if (!trace) return null;
    const result = await replayTrace(trace);
    await this.repo.putTrace(
      appendTraceStep(trace, {
        at: new Date().toISOString(),
        actor,
        actorKind: 'human',
        kind: 'replay',
        summary: result.reproduced
          ? `Replayed on the stored snapshot: same verdict (${result.status}), snapshot intact.`
          : `Replay did not reproduce: snapshot ${result.snapshotIntact ? 'intact' : 'MODIFIED'}, verdict ${result.status}.`,
        refs: [trace.traceId],
        passed: result.reproduced,
      }),
    );
    return { traceId: trace.traceId, ...result };
  }

  /** Jira comment/update trigger: the issue's context changed since its last analysis. */
  async markContextChanged(
    tenantId: string,
    issueKey: string,
    event: string,
    by: string | null,
    now = new Date(),
  ) {
    await this.repo.markDrift({ tenantId, issueKey, changedAt: now.toISOString(), event, by });
    await this.traceStep(
      tenantId,
      issueKey,
      {
        actor: 'jira-event',
        actorKind: 'system',
        kind: 'drift',
        summary: `Context changed (${event}) after this analysis. Re-run to weigh it.`,
        refs: [issueKey],
      },
      now,
    );
  }
}

/** Trace without the raw snapshot text (the UI needs steps, not the evidence dump). */
export function publicTrace(t: DecisionTrace) {
  const { snapshot, ...rest } = t;
  return { ...rest, snapshotRecords: snapshot.length };
}
