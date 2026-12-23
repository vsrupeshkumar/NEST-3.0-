/**
 * The case service: analysis, review queue, case timeline, audit-chain
 * verification and collective-memory lookups.
 *
 * Every dependency is injected: the evidence transport (a Jira-shaped
 * fetcher, a Confluence-shaped fetcher or null) and the key-value store.
 * Nothing here reads a platform singleton, so the same code runs in tests,
 * benchmarks, the demo script and the standalone app.
 */
import { certifyFindings } from '../core/certificate';
import { setMany } from '../storage/batch';
import { groupFindings, maxSeverity, selectFindings, type ConflictGroup } from '../core/grouping';
export { rankFindings } from '../core/grouping';
export { getMany, setMany, KVS_BATCH_SIZE } from '../storage/batch';
import { z } from 'zod';
import { JiraAdapter } from '../integrations/jira';
import type { ConfluenceFetcher } from '../integrations/confluence';
import { normalizeAll } from '../core/normalizer';
import { analyze, type AnalysisResult } from '../core/contradiction';
import { digestPayload } from '../core/digest';
import { orderReviewQueue } from '../core/queue';
import { isValidFinding } from '../core/findingValidation';
import { consumeRateLimitToken } from '../core/rateLimit';
import { draftProposal } from '../core/remediation';
import { publicMessage } from '../security/guard';
import { APP_VERSION } from '../core/version';

import { KvsCaseRepository, type KvsLike, type CaseRecord } from '../storage/caseStore';
import { KvsAuditRepository, type AuditSinkLike } from '../storage/auditStore';
import { KvsProposalRepository } from '../storage/proposalStore';
import { recordAuditEvent, verifyAuditChain, type AuditSink } from '../audit/auditLog';
import { MemoryService } from '../memory/service';
import { LabsService } from '../labs/service';
import { readIssueRecord } from './record';
import { decideProposal, DecisionError } from '../core/execution';
import type { EvidenceRecord, Finding, Proposition, RemediationProposal } from '../core/types';
import type { JiraFetcher } from '../integrations/jira';

// ---------------------------------------------------------------------------
// Validation schemas
// ---------------------------------------------------------------------------

const issueKeySchema = z.string().regex(/^[A-Z][A-Z0-9]*-\d+$/, 'valid Jira issue key required');

type ProbeState = 'available' | 'degraded' | 'unavailable' | 'not-installed';

/**
 * Probe each evidence source with the caller's own transport. No host
 * product's agent or MCP module is wired into the standalone app, so those
 * are reported as `not-wired`, never as `available`.
 */
export async function healthCore(jiraFetcher: JiraFetcher, confluenceFetcher: ConfluenceFetcher) {
  const integrations = {
    jira: 'unavailable' as ProbeState | 'not-wired',
    confluence: 'unavailable' as ProbeState,
    teamworkGraph: 'not-wired' as const,
    rovoAgent: 'not-wired' as const,
    mcp: 'not-wired' as const,
  };
  try {
    const res = await jiraFetcher('/rest/api/3/myself');
    integrations.jira = res.ok
      ? 'available'
      : res.status === 401 || res.status === 403
        ? 'unavailable'
        : 'degraded';
  } catch {
    integrations.jira = 'unavailable';
  }
  try {
    // One page, no body: cheapest call that proves Confluence answers this user.
    const res = await confluenceFetcher('/wiki/api/v2/spaces?limit=1');
    integrations.confluence = res.ok
      ? 'available'
      : res.status === 404
        ? 'not-installed'
        : res.status === 401 || res.status === 403
          ? 'unavailable'
          : 'degraded';
  } catch {
    integrations.confluence = 'unavailable';
  }
  return {
    app: 'contextcourt-ai',
    version: APP_VERSION,
    integrations,
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Shared investigation pipeline used by every caller (UI, agent tools, the
 * operating loop). Builds evidence from authorized Jira content (description +
 * comments, read with the caller's own transport), normalizes it, and classifies
 * contradictions. Missing evidence yields CONSISTENT/INSUFFICIENT_EVIDENCE —
 * never a verified contradiction.
 *
 * Findings and a case record are persisted (tenant-scoped KVS) so the Review
 * queue, case list, and prepare-remediation operate on real stored state
 * instead of an unreachable path (defect CC-002). Every run — success or
 * failure — is recorded in the tenant's digest-chained audit ledger, so the
 * Audit ledger view reflects real activity, not a static placeholder.
 */
export interface InvestigateDeps {
  /** The evidence transport (tests pass a fake; the standalone app passes its own source). */
  jiraFetcher: JiraFetcher;
  /** The key-value store cases, findings, audit and memory live in. */
  kvs: KvsLike & AuditSinkLike;
  /** Injected audit sink (tests pass a fake). */
  auditSink?: AuditSink;
  /**
   * Injected Confluence transport. `null` disables Confluence context (e.g.
   * a site without Confluence); undefined means the same.
   */
  confluenceFetcher?: ConfluenceFetcher | null;
  /** Who started the analysis, for the decision trace (an agent caller passes 'agent'). */
  actorKind?: 'human' | 'agent';
  /** Receives exactly what the analysis read (the operating loop's knowledge graph ingests it). */
  onEvidence?: (
    evidence: EvidenceRecord[],
    propositions: Proposition[],
    authors: Record<string, string | null>,
  ) => Promise<void> | void;
}

export async function investigateIssueCore(
  cloudId: string,
  userId: string,
  issueKey: string,
  deps: InvestigateDeps,
) {
  // Rate limit (topic 1): analysis is the expensive, abusable operation —
  // one bucket per tenant+user, persisted in KVS so budgets survive invocations.
  const rlStore = deps.kvs as unknown as import('../core/rateLimit').RateLimitStore;
  const rl = await consumeRateLimitToken({
    store: rlStore,
    tenantId: cloudId,
    userId,
    action: 'analyze',
    clock: { now: () => Date.now() },
  });
  if (!rl.allowed) {
    return {
      status: 'ANALYSIS_FAILED',
      error: `rate limit exceeded — retry in ${rl.retryAfterSeconds}s`,
      rateLimited: true,
      retryAfterSeconds: rl.retryAfterSeconds,
    };
  }
  const fetcher = deps.jiraFetcher;
  const kvsClient = deps.kvs;
  const auditSink: AuditSink = deps.auditSink ?? new KvsAuditRepository(kvsClient);
  const adapter = new JiraAdapter(fetcher);
  let evidence: EvidenceRecord[] = [];
  try {
    const labs = new LabsService({ kvs: kvsClient, audit: auditSink });
    const record = await readIssueRecord(
      cloudId,
      userId,
      issueKey,
      adapter,
      deps.confluenceFetcher ?? null,
      labs,
    );
    const { issue, context } = record;
    evidence = record.evidence;

    const propositions = normalizeAll(evidence);
    const result = analyze({
      tenantId: cloudId,
      evidence,
      propositions,
      affectedWork: [{ type: 'jira_issue', key: issue.key }],
    });

    // Persist findings + case so downstream actions (get-case, get-impact,
    // prepare-remediation, review queue) can operate on stored state.
    const stored = await persistAnalysisResult(cloudId, userId, issue.key, result, kvsClient, propositions);
    if (deps.onEvidence) {
      const authored = LabsService.authoredRecords(evidence, [
        issue,
        ...context.linkedIssues.map((l) => l.issue),
      ]);
      await Promise.resolve(
        deps.onEvidence(
          evidence,
          propositions,
          Object.fromEntries(authored.map((r) => [r.evidence.id, r.author])),
        ),
      ).catch(() => undefined);
    }

    // Proof-carrying verdicts: each stored verified finding gets a sealed
    // certificate that an independent checker can re-derive. Never affects
    // the verdict. Findings a case does not keep get no certificate.
    // What the case keeps is what callers, certificates and memory work on:
    // a large issue's full finding list would not fit a response, an
    // agent's context or one stored value. Conflicts summarize all of them.
    const keptIds = stored ? new Set(stored.storedFindingIds) : null;
    const keptFindings = keptIds ? result.findings.filter((f) => keptIds.has(f.findingId)) : result.findings;
    const conflicts = stored?.conflictSummaries ?? [];
    await certifyFindings(keptFindings, propositions, evidence)
      .then((certs) => labs.storeCertificates(cloudId, certs))
      .catch(() => 0);

    // Collective memory: context pack, gaps, recalled precedents and the
    // decision trace. Runs after the verdict and never changes it; a memory
    // failure is reported, not allowed to fail the analysis.
    const memory = await new MemoryService(kvsClient)
      .afterAnalysis({
        tenantId: cloudId,
        userId,
        actorKind: deps.actorKind ?? 'human',
        issueKey: issue.key,
        evidence,
        propositions,
        status: result.status,
        findings: keptFindings,
        sourceTitles: [
          ...context.pages.map((pg) => pg.title),
          ...context.linkedIssues.map(({ issue: li }) => li.summary),
        ],
        skipped: context.skipped,
        sources: {
          linkedIssues: context.linkedIssues.length,
          confluencePages: context.pages.length,
          skipped: context.skipped.length,
        },
      })
      .catch((err: unknown) => ({ error: publicMessage(err, 'memory unavailable', 'analyzeIssue') }));

    // Knowledge continuity: who stated which claim, from the same reads.
    // Never affects the verdict; a failure here is swallowed.
    await labs
      .captureKnowledge(
        cloudId,
        issue.key,
        LabsService.authoredRecords(evidence, [issue, ...context.linkedIssues.map((l) => l.issue)]),
      )
      .catch(() => 0);

    await recordAnalysisAuditEvent(auditSink, cloudId, userId, issue.key, {
      result: 'success',
      detail: result.status,
      linkedEvidenceIds: evidence.map((e) => e.id),
      findingCount: result.findings.length,
    });

    return {
      status: result.status,
      issue: { key: issue.key, summary: issue.summary, status: issue.status },
      findings: keptFindings,
      findingCount: result.findings.length,
      ...(conflicts.length ? { conflicts } : {}),
      ...(stored && stored.omittedFindings > 0 ? { omittedFindings: stored.omittedFindings } : {}),
      evidenceCount: evidence.length,
      sources: {
        linkedIssues: context.linkedIssues.map(({ issue: li, relation }) => ({
          key: li.key,
          summary: li.summary,
          relation,
        })),
        confluencePages: context.pages.map((pg) => ({ id: pg.id, title: pg.title, webPath: pg.webPath })),
        skipped: context.skipped,
      },
      evaluatedAt: result.evaluatedAt,
      ...(stored ? { caseId: stored.caseId } : {}),
      memory: memoryView(memory),
    };
  } catch (err) {
    const message = publicMessage(err, 'analysis failed', 'analyzeIssue', { cloudId, accountId: userId });
    await recordAnalysisAuditEvent(auditSink, cloudId, userId, issueKey, {
      result: 'failure',
      detail: message,
      linkedEvidenceIds: evidence.map((e) => e.id),
      findingCount: 0,
    }).catch(() => undefined);
    return {
      status: 'ANALYSIS_FAILED',
      error: message,
    };
  }
}

/** What the UI and agents receive from the memory layer. */
export function memoryView(m: Awaited<ReturnType<MemoryService['afterAnalysis']>> | { error: string }) {
  if ('error' in m) return { available: false as const, error: m.error };
  return {
    available: true as const,
    context: {
      tokensInScope: m.pack.tokensInScope,
      tokensSent: m.pack.tokensSent,
      reduction: m.pack.reduction,
      sentCount: m.pack.sentCount,
      rejectedCount: m.pack.rejectedCount,
      verdictPreserved: m.pack.verdictPreserved,
      items: m.pack.items,
    },
    gaps: m.gaps,
    recalls: m.recalls,
    traceId: m.traceId,
    why: m.why,
    totals: m.stats,
  };
}

/** One audit event per analysis run, chained into the tenant ledger. */
async function recordAnalysisAuditEvent(
  sink: AuditSink,
  tenantId: string,
  userId: string,
  issueKey: string,
  info: { result: 'success' | 'failure'; detail: string; linkedEvidenceIds: string[]; findingCount: number },
): Promise<void> {
  await recordAuditEvent(
    sink,
    {
      tenantId,
      actor: userId,
      action: 'analysis_run',
      target: issueKey,
      result: info.result,
      linkedEvidenceIds: info.linkedEvidenceIds,
      requestFingerprint: await digestPayload({
        action: 'analysis_run',
        actor: userId,
        issueKey,
        detail: info.detail,
        findingCount: info.findingCount,
      }),
    },
    new Date(),
  );
}

/**
 * A case keeps at most this many findings. A 2,000-comment issue can yield
 * ~49,000 findings; one case record listing them all is ~1 MB, above a
 * typical key-value store's value size limit, and writing them one by one
 * takes far longer than one request should run. The most important findings are kept (verified before
 * potential, then severity, then confidence) and the rest are counted.
 */
export const CASE_FINDING_CAP = 500;
/** Conflict summaries a case keeps (most important first); the rest are counted. */
export const CASE_CONFLICT_CAP = 100;

/**
 * The findings a case stores: all of them, or CASE_FINDING_CAP chosen so that
 * every conflict keeps its most important finding before any conflict gets
 * a second one.
 */
export function findingsToStore(
  findings: Finding[],
  propositions: Proposition[] = [],
  groups: ConflictGroup[] = findings.length > CASE_FINDING_CAP ? groupFindings(findings, propositions) : [],
): Finding[] {
  return findings.length > CASE_FINDING_CAP ? selectFindings(findings, groups, CASE_FINDING_CAP) : findings;
}

/**
 * Persist findings under `finding:{tenant}:{id}` and upsert one case record
 * covering the analysis. Only meaningful results (verified / potential)
 * create a case; CONSISTENT / INSUFFICIENT_EVIDENCE / failed analyses are
 * reported to the caller but not stored as cases. At most CASE_FINDING_CAP
 * findings are stored, written in batches.
 */
export async function persistAnalysisResult(
  tenantId: string,
  userId: string,
  issueKey: string,
  result: AnalysisResult,
  kvsClient: KvsLike,
  propositions: Proposition[] = [],
): Promise<{
  caseId: string;
  storedFindings: number;
  omittedFindings: number;
  conflicts: number;
  storedFindingIds: string[];
  /** The case's conflict summaries (at most CASE_CONFLICT_CAP). */
  conflictSummaries: ConflictGroup[];
} | null> {
  const meaningful =
    result.status === 'VERIFIED_CONTRADICTION' || result.status === 'POTENTIAL_CONTRADICTION';
  if (!meaningful || result.findings.length === 0) return null;

  const caseRepo = new KvsCaseRepository(kvsClient);
  const now = new Date().toISOString();
  const caseId = `case-${issueKey.toLowerCase()}`;

  const total = result.findings.length;
  const groups = groupFindings(result.findings, propositions);
  const kept = findingsToStore(result.findings, propositions, groups);
  const summaries = groups.slice(0, CASE_CONFLICT_CAP);
  await setMany(
    kvsClient,
    kept.map((finding) => ({ key: `finding:${tenantId}:${finding.findingId}`, value: finding })),
  );

  const existing = await caseRepo.get(tenantId, caseId);
  const keptIds = kept.map((f) => f.findingId);
  let findingIds = Array.from(new Set([...(existing?.findingIds ?? []), ...keptIds]));
  // Over the cap: this analysis's most important findings first, then
  // earlier ones while room remains.
  if (findingIds.length > CASE_FINDING_CAP) {
    findingIds = Array.from(new Set([...keptIds, ...(existing?.findingIds ?? [])])).slice(
      0,
      CASE_FINDING_CAP,
    );
  }
  // Severity of the case reflects every finding, stored or not.
  const severity = maxSeverity(result.findings);
  const omitted = total - kept.length;

  const record: CaseRecord = {
    caseId,
    tenantId,
    title: `${issueKey}: ${total} contradiction finding(s)`,
    status: result.status,
    severity,
    findingIds,
    ...(omitted > 0 ? { findingCount: total, omittedFindings: omitted } : {}),
    conflicts: summaries,
    ...(groups.length > CASE_CONFLICT_CAP ? { conflictCount: groups.length } : {}),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    owner: userId,
  };
  await caseRepo.put(record);
  return {
    caseId,
    storedFindings: kept.length,
    omittedFindings: omitted,
    conflicts: groups.length,
    storedFindingIds: keptIds,
    conflictSummaries: summaries,
  };
}

// ---------------------------------------------------------------------------
// Review queue — proposals: list, decide, execute
// ---------------------------------------------------------------------------

const prepareSchema = z.object({
  caseId: z.string().regex(/^[A-Za-z0-9_-]+$/, 'valid case id required'),
  findingId: z.string().min(1),
  operation: z
    .enum([
      'create_remediation_issue',
      'request_missing_approval',
      'add_decision_reference',
      'flag_requirement_mismatch',
      'recommend_review',
      'assign_followup_owner',
    ])
    .default('add_decision_reference'),
});

/** Draft a remediation proposal (pending a second person's approval). Shared by the UI and the operating loop. */
export async function prepareProposalCore(
  cloudId: string,
  userId: string,
  payload: unknown,
  kvsClient: KvsLike,
) {
  const parsed = prepareSchema.safeParse(payload);
  if (!parsed.success)
    return { status: 'INVALID_INPUT', error: parsed.error.issues[0]?.message ?? 'invalid input' };

  const rl = await consumeRateLimitToken({
    store: kvsClient as unknown as import('../core/rateLimit').RateLimitStore,
    tenantId: cloudId,
    userId,
    action: 'prepare',
    clock: { now: () => Date.now() },
  });
  if (!rl.allowed) {
    return {
      status: 'RATE_LIMITED',
      error: `too many proposal preparations — retry in ${rl.retryAfterSeconds}s`,
      retryAfterSeconds: rl.retryAfterSeconds,
    };
  }
  const caseRepo = new KvsCaseRepository(kvsClient);
  const record = await caseRepo.get(cloudId, parsed.data.caseId);
  if (!record) return { status: 'NOT_FOUND', error: 'case not found for this tenant' };
  const storedFinding = await kvsClient.get(`finding:${cloudId}:${parsed.data.findingId}`);
  if (!isValidFinding(storedFinding) || storedFinding.tenantId !== cloudId) {
    return {
      status: 'NOT_FOUND',
      error: 'finding not found for this case (or its stored record is invalid)',
    };
  }
  const finding: Finding = storedFinding;

  try {
    const draft = await draftProposal({
      tenantId: cloudId,
      caseId: record.caseId,
      finding,
      operation: parsed.data.operation,
      expectedChange: `Proposed by ContextCourt for case ${record.caseId}: ${parsed.data.operation}`,
      actor: userId,
      now: new Date(),
    });
    const proposal: RemediationProposal = { ...draft.proposal, state: 'PENDING_APPROVAL', binding: null };
    const repo = new KvsProposalRepository(kvsClient);
    await repo.put(proposal);
    const audit = new KvsAuditRepository(kvsClient as unknown as AuditSinkLike);
    await recordAuditEvent(
      audit,
      {
        tenantId: cloudId,
        actor: userId,
        action: 'prepare_remediation',
        target: proposal.id,
        result: 'success',
        linkedEvidenceIds: proposal.supportingFindingIds,
        requestFingerprint: await digestPayload({
          action: 'prepare_remediation',
          actor: userId,
          payloadDigest: proposal.payloadDigest,
        }),
      },
      new Date(),
    );
    await new MemoryService(kvsClient)
      .traceStep(cloudId, proposal.target, {
        actor: userId,
        actorKind: 'human',
        kind: 'propose',
        summary: `Drafted ${proposal.id}: ${proposal.operation} on ${proposal.target} (${proposal.risk} risk), pending a second person's approval.`,
        refs: [proposal.id, ...proposal.supportingFindingIds],
      })
      .catch(() => undefined);
    return { status: 'OK', proposalId: proposal.id, state: proposal.state };
  } catch (err) {
    return {
      status: 'PROPOSAL_FAILED',
      error: publicMessage(err, 'proposal generation failed', 'prepareProposal'),
    };
  }
}

/**
 * Ranked queue as seen by one viewer. `viewerId` MUST be the invoking user's
 * accountId: it drives viewerIsActor / viewerIsApprover, which the UI uses to
 * enable Approve (non-authors) and Execute (approver on record). Passing ''
 * made Execute permanently disabled in the live product (B-04).
 */
export async function listProposalsCore(cloudId: string, viewerId: string, kvsClient: KvsLike) {
  const repo = new KvsProposalRepository(kvsClient);
  const ranked = orderReviewQueue(await repo.list(cloudId));
  return {
    proposals: ranked.map((r) => ({
      ...publicProposal(r.proposal, viewerId),
      priorityExplanation: r.priorityExplanation,
      verification: r.proposal.verification ?? null,
    })),
  };
}

/**
 * Shared decision path (app + tests). The proposal is re-read from the
 * store immediately before the state transition, so a second, conflicting
 * decision made after the first one committed finds a non-PENDING state and
 * fails safely (ET-243). Residual limitation: KVS has no compare-and-swap, so
 * two truly concurrent decisions can interleave reads; the design accepts
 * last-writer-wins on the state field and records both audit events — see
 * docs/ARCHITECTURE_DECISIONS.md (ADR-007).
 */
export async function decideProposalCore(
  cloudId: string,
  accountId: string,
  proposalId: string,
  decision: 'approve' | 'reject',
  rationale: string | null | undefined,
  kvsClient: KvsLike,
) {
  // Rate limit: decisions get a generous but bounded budget.
  const rl = await consumeRateLimitToken({
    store: kvsClient as unknown as import('../core/rateLimit').RateLimitStore,
    tenantId: cloudId,
    userId: accountId,
    action: 'decide',
    clock: { now: () => Date.now() },
  });
  if (!rl.allowed) {
    return {
      status: 'RATE_LIMITED',
      error: `too many decisions — retry in ${rl.retryAfterSeconds}s`,
      retryAfterSeconds: rl.retryAfterSeconds,
    };
  }
  const repo = new KvsProposalRepository(kvsClient);
  const proposal = await repo.get(cloudId, proposalId);
  if (!proposal) return { status: 'NOT_FOUND', error: 'proposal not found for this tenant' };

  try {
    const updated = decideProposal({
      proposal,
      decision,
      approverUserId: accountId,
      now: new Date(),
      rationale: rationale ?? null,
    });
    await repo.put(updated);
    const audit = new KvsAuditRepository(kvsClient as unknown as AuditSinkLike);
    await recordAuditEvent(
      audit,
      {
        tenantId: cloudId,
        actor: accountId,
        action: decision === 'approve' ? 'proposal_approved' : 'proposal_rejected',
        target: proposal.id,
        result: 'success',
        linkedEvidenceIds: proposal.supportingFindingIds,
        requestFingerprint: await digestPayload({
          action: decision,
          actor: accountId,
          payloadDigest: proposal.payloadDigest,
        }),
      },
      new Date(),
    );
    const memory = new MemoryService(kvsClient);
    await memory
      .traceStep(cloudId, proposal.target, {
        actor: accountId,
        actorKind: 'human',
        kind: 'decide',
        summary: `${decision === 'approve' ? 'Approved' : 'Rejected'} ${proposal.id}${rationale ? `: "${rationale}"` : ''}.`,
        refs: [proposal.id],
        passed: decision === 'approve',
      })
      .catch(() => undefined);
    if (decision === 'reject') {
      await memory
        .learn(
          cloudId,
          updated,
          await loadStoredFinding(kvsClient, cloudId, proposal),
          'rejected_by_reviewer',
          accountId,
        )
        .catch(() => undefined);
    }
    return { status: 'OK', proposal: publicProposal(updated, accountId) };
  } catch (err) {
    if (err instanceof DecisionError) {
      return { status: 'DECISION_REJECTED', error: err.message, code: err.code };
    }
    return { status: 'DECISION_FAILED', error: publicMessage(err, 'decision failed', 'decideProposal') };
  }
}

/** The first stored, valid finding a proposal rests on (tenant-checked). */
async function loadStoredFinding(kvsClient: KvsLike, tenantId: string, proposal: RemediationProposal) {
  const id = proposal.supportingFindingIds[0];
  if (!id) return null;
  const value = await kvsClient.get(`finding:${tenantId}:${id}`);
  return isValidFinding(value) && value.tenantId === tenantId ? (value as Finding) : null;
}

/**
 * Case lifecycle timeline: every audited event that belongs to this case —
 * its analysis runs (target = the issue key derived from the case id), the
 * case record itself, and the proposals raised for it (prepare/decide/
 * execute/verify/cancel events target the proposal id).
 */
export async function getCaseTimelineCore(
  cloudId: string,
  caseId: string,
  kvsClient: KvsLike,
): Promise<{
  status: string;
  events: Array<{ actor: string; action: string; target: string; timestamp: string; result: string }>;
  proposals: Array<{ id: string; state: string; operation: string }>;
}> {
  const caseRepo = new KvsCaseRepository(kvsClient);
  const record = await caseRepo.get(cloudId, caseId);
  if (!record) return { status: 'NOT_FOUND', events: [], proposals: [] };

  // Issue key from the deterministic case id (case-pay-142 → PAY-142).
  const issueKey = caseId.replace(/^case-/, '').toUpperCase();
  const proposalRepo = new KvsProposalRepository(kvsClient);
  const caseProposals = (await proposalRepo.list(cloudId)).filter((p) => p.caseId === caseId);

  const audit = new KvsAuditRepository(kvsClient as unknown as AuditSinkLike);
  const all = await audit.readAll(cloudId);
  const targets = new Set<string>([issueKey, caseId, ...caseProposals.map((p) => p.id)]);
  const events = all
    .filter((e) => targets.has(e.target))
    .map((e) => ({
      actor: e.actor,
      action: e.action,
      target: e.target,
      timestamp: e.timestamp,
      result: e.result,
    }));

  return {
    status: 'OK',
    events,
    proposals: caseProposals.map((p) => ({ id: p.id, state: p.state, operation: p.operation })),
  };
}

/**
 * Interactive tamper-evidence for the Audit ledger UI: verifies the tenant's
 * digest chain on demand and reports the event count, so "tamper-evident" is
 * a button a human can press, not just a claim in the docs.
 */
export async function verifyAuditChainCore(
  cloudId: string,
  kvsClient: KvsLike,
): Promise<{ status: string; valid: boolean; eventCount: number; firstEventAt: string | null }> {
  const audit = new KvsAuditRepository(kvsClient as unknown as AuditSinkLike);
  const events = await audit.readAll(cloudId);
  if (events.length === 0) {
    return { status: 'OK', valid: true, eventCount: 0, firstEventAt: null };
  }
  const valid = await verifyAuditChain(audit as never, cloudId);
  return {
    status: 'OK',
    valid,
    eventCount: events.length,
    firstEventAt: events[0]!.timestamp,
  };
}

/**
 * Proposal view for the UI: the approver identity is exposed only to make
 * self-approval preventable in the interface; execution requires the
 * binding to match the authenticated user server-side regardless.
 */
function publicProposal(p: RemediationProposal, viewerId: string) {
  return {
    id: p.id,
    caseId: p.caseId,
    target: p.target,
    operation: p.operation,
    expectedChange: p.expectedChange,
    risk: p.risk,
    state: p.state,
    actor: p.actor,
    createdAt: p.createdAt,
    supportingFindingIds: p.supportingFindingIds,
    payloadDigest: p.payloadDigest,
    approverId: p.binding?.approverUserId ?? null,
    expiresAt: p.binding?.expiresAt ?? null,
    viewerIsActor: p.actor === viewerId,
    viewerIsApprover: p.binding?.approverUserId === viewerId,
    decisionRationale: p.decisionRationale ?? null,
    verification: p.verification ?? null,
    // 0.10.0: a ruling, the evidence it is bound to, and whether the original
    // conflict is proven resolved (a landed write alone never is).
    ruling: p.ruling
      ? {
          id: p.ruling.id,
          kind: p.ruling.kind,
          action: p.ruling.action,
          ruled: p.ruling.ruled.statement,
          overruled: p.ruling.overruled.map((o) => o.statement),
          expiresAt: p.ruling.expiresAt,
          rationale: p.ruling.rationale,
          followedRecommendation: p.ruling.recommendation.followed,
          ruledBy: p.ruling.ruledBy,
        }
      : null,
    evidenceBound: !!p.evidenceFingerprint,
    staleEvidence: p.staleEvidence ?? null,
    resolution: p.resolution ?? null,
  };
}

// ---------------------------------------------------------------------------
// Collective memory: search, overview, decision trace, replay
// ---------------------------------------------------------------------------

const memoryQuerySchema = z.string().trim().min(1).max(300);
const traceRefSchema = z
  .object({
    issueKey: issueKeySchema.optional(),
    traceId: z
      .string()
      .regex(/^tr_[A-Za-z0-9_]+$/)
      .optional(),
  })
  .refine((r) => r.issueKey || r.traceId, 'issueKey or traceId required');

export async function searchMemoryCore(
  kvsClient: KvsLike,
  cloudId: string,
  accountId: string,
  query: unknown,
) {
  const q = memoryQuerySchema.safeParse(query);
  if (!q.success) return { status: 'INVALID_INPUT', error: 'a question of 1–300 characters is required' };
  return { status: 'OK', ...(await new MemoryService(kvsClient).search(cloudId, accountId, q.data)) };
}

export async function decisionTraceCore(kvsClient: KvsLike, cloudId: string, ref: unknown) {
  const r = traceRefSchema.safeParse(ref);
  if (!r.success) return { status: 'INVALID_INPUT', error: 'issueKey or traceId required' };
  const t = await new MemoryService(kvsClient).trace(cloudId, r.data);
  return t
    ? { status: 'OK', ...t }
    : { status: 'NOT_FOUND', error: 'no decision trace yet: analyze the issue first' };
}

export async function replayTraceCore(kvsClient: KvsLike, cloudId: string, accountId: string, ref: unknown) {
  const r = traceRefSchema.safeParse(ref);
  if (!r.success) return { status: 'INVALID_INPUT', error: 'issueKey or traceId required' };
  const out = await new MemoryService(kvsClient).replay(cloudId, r.data, accountId);
  return out
    ? { ...out, status: 'OK' as const, replayStatus: out.status }
    : { status: 'NOT_FOUND', error: 'no decision trace to replay' };
}
