/**
 * Forge backend resolvers for the Custom UI.
 *
 * Thin layer: validate input (zod), enforce tenant context, delegate to core
 * modules and the Jira adapter. In the Forge runtime the Jira fetcher uses
 * api.asUser().requestJira, so calls run with the invoking user's permissions.
 * (The top-level `requestJira` export of @forge/api is provider 'none' —
 * anonymous — and must never be used here; a contract test enforces this.)
 */
import { certifyFindings } from '../core/certificate';
import { getMany, setMany } from '../storage/batch';
import { groupFindings, maxSeverity, selectFindings, type ConflictGroup } from '../core/grouping';
export { rankFindings } from '../core/grouping';
export { getMany, setMany, KVS_BATCH_SIZE } from '../storage/batch';
import Resolver from '@forge/resolver';
import api, { assumeTrustedRoute } from '@forge/api';
import { z } from 'zod';
import { JiraAdapter } from '../integrations/jira';
import { buildContextEvidence, buildIssueEvidence } from '../integrations/evidence';
import { ConfluenceAdapter, type ConfluenceFetcher } from '../integrations/confluence';
import { gatherIssueContext } from '../integrations/context';
import { normalizeAll } from '../core/normalizer';
import { analyze, type AnalysisResult } from '../core/contradiction';
import { digestPayload, sha256Hex } from '../core/digest';
import { cancelProposal, decideProposal, executeProposal, DecisionError } from '../core/execution';
import { verifyExecutionOutcome } from '../core/verification';
import { orderReviewQueue } from '../core/queue';
import { isValidFinding } from '../core/findingValidation';
import { consumeRateLimitToken } from '../core/rateLimit';
import { claimExecution, type LockKvs } from '../storage/execLock';
import { createCircuitBreaker, resilientJiraFetcher } from '../core/reliability';
import { draftProposal } from '../core/remediation';
import { hardenResolver, publicMessage } from '../security/guard';
import { APP_VERSION } from '../core/version';

import { KvsCaseRepository, type KvsLike, type CaseRecord } from '../storage/caseStore';
import { KvsAuditRepository, type AuditSinkLike } from '../storage/auditStore';
import { KvsProposalRepository } from '../storage/proposalStore';
import { recordAuditEvent, verifyAuditChain, type AuditSink } from '../audit/auditLog';
import { kvs } from '@forge/kvs';
import { MemoryService } from '../memory/service';
import { LabsService } from '../labs/service';
import { registerLabsResolvers } from './labs';
import { registerOsResolvers } from './os';
import { registerPassportResolvers } from './passport';
import { registerResolutionResolvers, resolutionService } from './resolution';
import type { EvidenceRecord, Finding, Proposition, RemediationProposal } from '../core/types';
import type { JiraFetcher } from '../integrations/jira';

// ---------------------------------------------------------------------------
// Production fetcher — user-scoped Jira REST access.
// ---------------------------------------------------------------------------

export const productionJiraFetcher: JiraFetcher = async (path, init) => {
  // Paths are constructed internally from regex-validated issue keys only, so
  // they qualify as trusted routes. Never pass raw user input here.
  const res = await api.asUser().requestJira(assumeTrustedRoute(path), {
    method: init?.method ?? 'GET',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    ...(init?.body ? { body: JSON.stringify(init.body) } : {}),
  });
  // A body that is not JSON (204, an HTML error page) reads as null.
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json };
};

/**
 * Production Confluence transport — user-scoped (asUser), so linked decision
 * pages are read with exactly the invoking user's Confluence permissions.
 */
export const productionConfluenceFetcher: ConfluenceFetcher = async (path) => {
  const res = await api.asUser().requestConfluence(assumeTrustedRoute(path), {
    headers: { accept: 'application/json' },
  });
  // A body that is not JSON (204, an HTML error page) reads as null.
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json };
};

/**
 * Production Jira transport wrapped with bounded timeout and a circuit
 * breaker (reliability topics 10–11): every external call gets a 10s budget;
 * five consecutive 5xx/429/network failures open the circuit for 30s and
 * calls fail fast with CircuitOpenError instead of piling on a struggling
 * provider. Never silently succeeds while the provider is down.
 */
const jiraBreaker = createCircuitBreaker({
  failureThreshold: 5,
  cooldownMs: 30_000,
  now: () => Date.now(),
});
export const resilientProductionJiraFetcher: JiraFetcher = (path, init) =>
  resilientJiraFetcher(productionJiraFetcher, jiraBreaker)(path, init) as never;

/** Writes go straight to Jira; reads for read-back go through the breaker. */
const RESOLUTION_WIRING = {
  jira: productionJiraFetcher,
  confluence: productionConfluenceFetcher,
  readBack: resilientProductionJiraFetcher,
};

// ---------------------------------------------------------------------------
// Validation schemas
// ---------------------------------------------------------------------------

const issueKeySchema = z.string().regex(/^[A-Z][A-Z0-9]*-\d+$/, 'valid Jira issue key required');

// ---------------------------------------------------------------------------
// Resolver handlers
// ---------------------------------------------------------------------------

// Every resolver below, and every one the register* helpers add, runs behind
// the request guard (payload shape, platform ids, error hygiene).
const resolver = hardenResolver(new Resolver());

/**
 * Health must be measured, not asserted (defect CC-004): the Jira state is
 * the result of an actual authorized probe call, not a hardcoded value.
 */
resolver.define('health', async () => {
  return healthCore(resilientProductionJiraFetcher, productionConfluenceFetcher);
});

type ProbeState = 'available' | 'degraded' | 'unavailable' | 'not-installed';

/**
 * Probe each product as the invoking user. Rovo agent and MCP server are
 * manifest modules the platform hosts — a resolver cannot probe them, so they
 * are reported as `declared`, never as `available`.
 */
export async function healthCore(jiraFetcher: JiraFetcher, confluenceFetcher: ConfluenceFetcher) {
  const integrations = {
    jira: 'unavailable' as ProbeState | 'not-wired',
    confluence: 'unavailable' as ProbeState,
    teamworkGraph: 'not-wired' as const,
    rovoAgent: 'declared' as const,
    mcp: 'declared' as const,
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

resolver.define('listCases', async (ctx: unknown) => {
  const c = ctx as { context?: { cloudId?: string } };
  if (!c.context?.cloudId) return { cases: [] };
  const repo = new KvsCaseRepository(kvs as unknown as KvsLike);
  return { cases: await repo.list(c.context.cloudId) };
});

resolver.define('listAuditEvents', async (ctx: unknown) => {
  const c = ctx as { context?: { cloudId?: string } };
  if (!c.context?.cloudId) return { events: [] };
  const audit = new KvsAuditRepository(kvs as unknown as AuditSinkLike);
  return { events: await audit.readAll(c.context.cloudId) };
});

const caseIdResolverSchema = z.string().regex(/^[A-Za-z0-9_-]+$/, 'valid case id required');

/** Full case record with its stored findings (tenant-isolated). */
resolver.define('getCase', async (ctx: unknown) => {
  const c = ctx as { payload?: unknown; context?: { cloudId?: string } };
  if (!c.context?.cloudId) return { status: 'UNAUTHENTICATED', error: 'tenant context missing' };
  const parsed = caseIdResolverSchema.safeParse((c.payload as { caseId?: unknown })?.caseId);
  if (!parsed.success) return { status: 'INVALID_INPUT', error: 'valid caseId required' };
  const repo = new KvsCaseRepository(kvs as unknown as KvsLike);
  const record = await repo.get(c.context.cloudId, parsed.data);
  if (!record) return { status: 'NOT_FOUND', case: null, findings: [] };
  const kvsClient = kvs as unknown as KvsLike;
  const findings: Finding[] = [];
  let invalidFindings = 0;
  const stored = await getMany(
    kvsClient,
    record.findingIds.map((id) => `finding:${c.context!.cloudId}:${id}`),
  );
  for (const id of record.findingIds) {
    const f = stored.get(`finding:${c.context.cloudId}:${id}`);
    // Storage-corruption defense (CC-025, now applied on this path too): a
    // malformed record is skipped and counted — never rendered or drafted
    // against as if it were a real finding.
    if (isValidFinding(f) && f.tenantId === c.context.cloudId) findings.push(f);
    else if (f) invalidFindings += 1;
  }
  return { status: 'OK', case: record, findings, ...(invalidFindings ? { invalidFindings } : {}) };
});

resolver.define('analyzeIssue', async (ctx: unknown) => {
  const c = ctx as { payload?: unknown; context?: { cloudId?: string; accountId?: string } };
  const payload = issueKeySchema.safeParse((c.payload as { issueKey?: unknown })?.issueKey);
  if (!payload.success) {
    return { status: 'ANALYSIS_FAILED', error: 'invalid input', detail: payload.error.issues };
  }
  const cloudId = c.context?.cloudId;
  const userId = c.context?.accountId;
  if (!cloudId || !userId) {
    return { status: 'ANALYSIS_FAILED', error: 'unauthenticated context' };
  }
  return investigateIssueCore(cloudId, userId, payload.data);
});

/**
 * Shared investigation pipeline used by the Custom UI resolver and the Rovo
 * action. Builds evidence from authorized Jira content (description +
 * comments, user-scoped via asUser), normalizes it, and classifies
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
  /** Injected Jira transport (tests pass a fake; production uses asUser). */
  jiraFetcher?: JiraFetcher;
  /** Injected KVS client (tests pass a fake). */
  kvs?: KvsLike & AuditSinkLike;
  /** Injected audit sink (tests pass a fake). */
  auditSink?: AuditSink;
  /**
   * Injected Confluence transport. `null` disables Confluence context (e.g.
   * a site without Confluence); undefined uses the production asUser fetcher.
   */
  confluenceFetcher?: ConfluenceFetcher | null;
  /** Who started the analysis, for the decision trace (the Rovo action passes 'agent'). */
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
  deps: InvestigateDeps = {},
) {
  // Rate limit (topic 1): analysis is the expensive, abusable operation —
  // one bucket per tenant+user, persisted in KVS so budgets survive invocations.
  const rlStore = (deps.kvs ?? kvs) as unknown as import('../core/rateLimit').RateLimitStore;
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
  const fetcher = deps.jiraFetcher ?? resilientProductionJiraFetcher;
  const kvsClient = (deps.kvs ?? kvs) as KvsLike & AuditSinkLike;
  const auditSink: AuditSink = deps.auditSink ?? new KvsAuditRepository(kvsClient);
  const adapter = new JiraAdapter(fetcher);
  let evidence: EvidenceRecord[] = [];
  try {
    const issue = await adapter.getIssue(issueKey);

    // Build evidence from authorized Jira content (description + comments)…
    const own = await buildIssueEvidence(cloudId, userId, issue);
    // …and from the issue's context: parent / linked issues and linked
    // Confluence decision pages, each read as the invoking user. Unreadable
    // sources are skipped and reported, never guessed.
    const confluenceFetcher =
      deps.confluenceFetcher === undefined ? productionConfluenceFetcher : deps.confluenceFetcher;
    const context = await gatherIssueContext(
      issue,
      adapter,
      confluenceFetcher ? new ConfluenceAdapter(confluenceFetcher) : null,
    );
    const contextual = await buildContextEvidence(cloudId, userId, context);
    // Experiment decisions linked to this issue are decision evidence too: a
    // comment that ships the losing variant is drift like any other.
    const labs = new LabsService({ kvs: kvsClient, audit: auditSink });
    const decided = await labs.decisionEvidence(cloudId, issue.key, userId).catch(() => []);
    evidence = [...own, ...contextual].map((b) => b.evidence).concat(decided);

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
    // a large issue's full finding list would not fit a resolver response,
    // an agent's context or Forge storage. Conflicts summarize all of them.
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

/** What the UI and the Rovo agent receive from the memory layer. */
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
 * ~49,000 findings; one case record listing them all is ~1 MB, above Forge
 * KVS's value size limit, and writing them one by one takes far longer than
 * a resolver may run. The most important findings are kept (verified before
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
  kvsClient: KvsLike = kvs as unknown as KvsLike,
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

const proposalIdResolverSchema = z.string().regex(/^prop_[A-Za-z0-9_-]+$/, 'valid proposal id required');
const decisionSchema = z.enum(['approve', 'reject']);
const rationaleSchema = z.string().max(500).optional();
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

/**
 * Prepare a remediation proposal from a stored finding (Custom UI path).
 * Mirrors the Rovo prepare-remediation action: draft only, PENDING_APPROVAL,
 * never executes. Rejected findings (consistent / insufficient evidence)
 * cannot generate proposals — enforced in draftProposal.
 */
resolver.define('prepareProposal', async (ctx: unknown) => {
  const c = ctx as {
    payload?: unknown;
    context?: { cloudId?: string; accountId?: string };
  };
  const cloudId = c.context?.cloudId;
  const userId = c.context?.accountId;
  if (!cloudId || !userId) return { status: 'UNAUTHENTICATED', error: 'tenant context missing' };
  return prepareProposalCore(cloudId, userId, c.payload);
});

/** Draft a remediation proposal (pending a second person's approval). Shared by the UI and the operating loop. */
export async function prepareProposalCore(
  cloudId: string,
  userId: string,
  payload: unknown,
  kvsClient: KvsLike = kvs as unknown as KvsLike,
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
 * Tenant's remediation proposals ranked by the documented review-utility
 * function (docs/QUEUE_DESIGN.md): severity-dominant, risk-boosted,
 * age-accruing, deterministic. Each item carries the explanation for its
 * rank and its independent post-execution verification state.
 */
resolver.define('listProposals', async (ctx: unknown) => {
  const c = ctx as { context?: { cloudId?: string; accountId?: string } };
  if (!c.context?.cloudId) return { proposals: [] };
  return listProposalsCore(c.context.cloudId, c.context.accountId ?? '');
});

/**
 * Ranked queue as seen by one viewer. `viewerId` MUST be the invoking user's
 * accountId: it drives viewerIsActor / viewerIsApprover, which the UI uses to
 * enable Approve (non-authors) and Execute (approver on record). Passing ''
 * made Execute permanently disabled in the live product (B-04).
 */
export async function listProposalsCore(
  cloudId: string,
  viewerId: string,
  kvsClient: KvsLike = kvs as unknown as KvsLike,
) {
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
 * Human decision on a pending proposal. The approver is the authenticated
 * invoking user; approving your own proposal is rejected (SelfApprovalError).
 */
resolver.define('decideProposal', async (ctx: unknown) => {
  const c = ctx as {
    payload?: unknown;
    context?: { cloudId?: string; accountId?: string };
  };
  const cloudId = c.context?.cloudId;
  const accountId = c.context?.accountId;
  if (!cloudId || !accountId) {
    return { status: 'UNAUTHENTICATED', error: 'tenant context missing' };
  }
  const body = (c.payload ?? {}) as { proposalId?: unknown; decision?: unknown; rationale?: unknown };
  const proposalId = proposalIdResolverSchema.safeParse(body.proposalId);
  const decision = decisionSchema.safeParse(body.decision);
  const rationale = rationaleSchema.safeParse(body.rationale);
  if (!proposalId.success || !decision.success) {
    return { status: 'INVALID_INPUT', error: 'valid proposalId and decision required' };
  }

  return decideProposalCore(
    cloudId,
    accountId,
    proposalId.data,
    decision.data,
    rationale.success ? rationale.data : null,
  );
});

/**
 * Shared decision path (resolver + tests). The proposal is re-read from the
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
  kvsClient: KvsLike = kvs as unknown as KvsLike,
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

/**
 * Execute an approved proposal. Only the approver on record may execute; the
 * authorization invariants (digest, expiry, replay, tenant) are re-checked.
 * The executed payload digest is registered so a replayed execution is
 * rejected permanently.
 */
resolver.define('executeProposal', async (ctx: unknown) => {
  const c = ctx as {
    payload?: unknown;
    context?: { cloudId?: string; accountId?: string };
  };
  const cloudId = c.context?.cloudId;
  const accountId = c.context?.accountId;
  if (!cloudId || !accountId) {
    return { status: 'UNAUTHENTICATED', error: 'tenant context missing' };
  }
  const proposalId = proposalIdResolverSchema.safeParse((c.payload as { proposalId?: unknown })?.proposalId);
  if (!proposalId.success) {
    return { status: 'INVALID_INPUT', error: 'valid proposalId required' };
  }

  const rl = await consumeRateLimitToken({
    store: kvs as unknown as import('../core/rateLimit').RateLimitStore,
    tenantId: cloudId,
    userId: accountId,
    action: 'execute',
    clock: { now: () => Date.now() },
  });
  if (!rl.allowed) {
    return {
      status: 'RATE_LIMITED',
      error: `too many executions — retry in ${rl.retryAfterSeconds}s`,
      retryAfterSeconds: rl.retryAfterSeconds,
    };
  }

  // B-06: claim the proposal before reading state, so two concurrent clicks
  // cannot both pass the executed-digest check and write twice.
  const claim = await claimExecution(kvs as unknown as LockKvs, cloudId, proposalId.data, accountId);
  if (!claim.ok) {
    return {
      status: 'CONFLICT',
      error: `this proposal is already being executed — retry in ${claim.retryAfterSeconds}s`,
      retryAfterSeconds: claim.retryAfterSeconds,
    };
  }
  try {
    return await executeClaimed(cloudId, accountId, proposalId.data);
  } finally {
    await claim.release().catch(() => undefined);
  }
});

async function executeClaimed(cloudId: string, accountId: string, proposalIdValue: string) {
  const repo = new KvsProposalRepository(kvs as unknown as KvsLike);
  const proposal = await repo.get(cloudId, proposalIdValue);
  if (!proposal) return { status: 'NOT_FOUND', error: 'proposal not found for this tenant' };

  // A ruling is applied by the resolution service: the evidence is re-read
  // first (a stale approval writes nothing) and the case is re-heard after.
  if (proposal.ruling) {
    const r = await resolutionService(RESOLUTION_WIRING).execute(cloudId, accountId, proposal.id);
    if (r.status !== 'OK') return r;
    return {
      status: 'OK',
      outcome: r.outcome,
      proposal: publicProposal(r.proposal, accountId),
      certificate: r.certificate,
    };
  }

  const executed = await repo.executedDigests(cloudId, proposal.id);
  const outcome = await executeProposal({
    proposal,
    executorUserId: accountId,
    executedDigests: executed,
    now: new Date(),
    fetcher: productionJiraFetcher,
  });

  const updated: RemediationProposal = { ...proposal, state: outcome.state };
  await repo.put(updated);
  if (outcome.state === 'EXECUTED') {
    await repo.recordExecutedDigest(cloudId, proposal.id, proposal.payloadDigest);

    // Independent post-execution verification: an accepted write is re-read
    // from Jira and compared with the proposal. Execution success and
    // verification success are recorded as two separate facts.
    const verification = await verifyExecutionOutcome({
      proposal,
      resultRef: outcome.resultRef,
      fetcher: resilientProductionJiraFetcher as never,
      now: new Date(),
    });
    updated.verification = verification;
    await repo.put(updated);
    const verificationAudit = new KvsAuditRepository(kvs as unknown as AuditSinkLike);
    await recordAuditEvent(
      verificationAudit,
      {
        tenantId: cloudId,
        actor: accountId,
        action: 'proposal_verified',
        target: proposal.id,
        result: verification.outcome === 'VERIFIED' ? 'success' : 'failure',
        linkedEvidenceIds: proposal.supportingFindingIds,
        requestFingerprint: await sha256Hex(
          JSON.stringify({
            action: 'proposal_verified',
            actor: accountId,
            payloadDigest: proposal.payloadDigest,
            outcome: verification.outcome,
          }),
        ),
      },
      new Date(),
    );
  }
  const audit = new KvsAuditRepository(kvs as unknown as AuditSinkLike);
  await recordAuditEvent(
    audit,
    {
      tenantId: cloudId,
      actor: accountId,
      action: 'proposal_executed',
      target: proposal.id,
      result: outcome.state === 'EXECUTED' ? 'success' : 'failure',
      linkedEvidenceIds: proposal.supportingFindingIds,
      requestFingerprint: await sha256Hex(
        JSON.stringify({
          action: 'proposal_executed',
          actor: accountId,
          payloadDigest: proposal.payloadDigest,
          outcome: outcome.state,
        }),
      ),
    },
    new Date(),
  );
  const memory = new MemoryService(kvs as unknown as KvsLike);
  await memory
    .traceStep(proposal.tenantId, proposal.target, {
      actor: accountId,
      actorKind: 'human',
      kind: 'execute',
      summary: `Executed ${proposal.id} exactly as approved → ${outcome.state}.`,
      refs: [proposal.id, outcome.resultRef ?? ''].filter(Boolean),
      passed: outcome.state === 'EXECUTED',
    })
    .catch(() => undefined);
  if (outcome.state === 'EXECUTED') {
    await memory
      .traceStep(proposal.tenantId, proposal.target, {
        actor: 'contextcourt-engine',
        actorKind: 'engine',
        kind: 'readback',
        summary:
          `Read back from Jira: ${updated.verification?.outcome ?? 'UNVERIFIED'}. ${updated.verification?.detail ?? ''}`.trim(),
        refs: [proposal.id],
        passed: updated.verification?.outcome === 'VERIFIED',
      })
      .catch(() => undefined);
    await memory
      .learnFromExecution(
        cloudId,
        updated,
        await loadStoredFinding(kvs as unknown as KvsLike, cloudId, proposal),
        accountId,
      )
      .catch(() => undefined);
  }
  return { status: 'OK', outcome, proposal: publicProposal(updated, accountId) };
}

/** The first stored, valid finding a proposal rests on (tenant-checked). */
async function loadStoredFinding(kvsClient: KvsLike, tenantId: string, proposal: RemediationProposal) {
  const id = proposal.supportingFindingIds[0];
  if (!id) return null;
  const value = await kvsClient.get(`finding:${tenantId}:${id}`);
  return isValidFinding(value) && value.tenantId === tenantId ? (value as Finding) : null;
}

/**
 * Cancel (withdraw/revoke) a proposal before execution.
 * Authority: the actor withdraws PENDING proposals; the approver on record
 * revokes APPROVED ones. Terminal states are irreversible by design.
 */
resolver.define('cancelProposal', async (ctx: unknown) => {
  const c = ctx as {
    payload?: unknown;
    context?: { cloudId?: string; accountId?: string };
  };
  const cloudId = c.context?.cloudId;
  const accountId = c.context?.accountId;
  if (!cloudId || !accountId) return { status: 'UNAUTHENTICATED', error: 'tenant context missing' };
  const body = (c.payload ?? {}) as { proposalId?: unknown; rationale?: unknown };
  const proposalId = proposalIdResolverSchema.safeParse(body.proposalId);
  const rationale = rationaleSchema.safeParse(body.rationale);
  if (!proposalId.success) return { status: 'INVALID_INPUT', error: 'valid proposalId required' };

  const repo = new KvsProposalRepository(kvs as unknown as KvsLike);
  const proposal = await repo.get(cloudId, proposalId.data);
  if (!proposal) return { status: 'NOT_FOUND', error: 'proposal not found for this tenant' };

  try {
    const updated = cancelProposal({
      proposal,
      requesterUserId: accountId,
      now: new Date(),
      rationale: rationale.success ? rationale.data : null,
    });
    await repo.put(updated);
    const audit = new KvsAuditRepository(kvs as unknown as AuditSinkLike);
    await recordAuditEvent(
      audit,
      {
        tenantId: cloudId,
        actor: accountId,
        action: 'proposal_cancelled',
        target: proposal.id,
        result: 'success',
        linkedEvidenceIds: proposal.supportingFindingIds,
        requestFingerprint: await digestPayload({
          action: 'proposal_cancelled',
          actor: accountId,
          payloadDigest: proposal.payloadDigest,
        }),
      },
      new Date(),
    );
    return { status: 'OK', proposal: publicProposal(updated, accountId) };
  } catch (err) {
    if (err instanceof DecisionError) {
      return { status: 'DECISION_REJECTED', error: err.message, code: err.code };
    }
    return { status: 'CANCEL_FAILED', error: publicMessage(err, 'cancel failed', 'cancelProposal') };
  }
});

/**
 * Case lifecycle timeline: every audited event that belongs to this case —
 * its analysis runs (target = the issue key derived from the case id), the
 * case record itself, and the proposals raised for it (prepare/decide/
 * execute/verify/cancel events target the proposal id).
 */
export async function getCaseTimelineCore(
  cloudId: string,
  caseId: string,
  kvsClient: KvsLike = kvs as unknown as KvsLike,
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
  kvsClient: KvsLike = kvs as unknown as KvsLike,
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

resolver.define('verifyAuditChain', async (ctx: unknown) => {
  const c = ctx as { context?: { cloudId?: string } };
  if (!c.context?.cloudId)
    return { status: 'UNAUTHENTICATED', valid: false, eventCount: 0, firstEventAt: null };
  return verifyAuditChainCore(c.context.cloudId);
});

resolver.define('getCaseTimeline', async (ctx: unknown) => {
  const c = ctx as { payload?: unknown; context?: { cloudId?: string } };
  if (!c.context?.cloudId) return { status: 'UNAUTHENTICATED', events: [], proposals: [] };
  const parsed = caseIdResolverSchema.safeParse((c.payload as { caseId?: unknown })?.caseId);
  if (!parsed.success) return { status: 'INVALID_INPUT', events: [], proposals: [] };
  return getCaseTimelineCore(c.context.cloudId, parsed.data);
});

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

function identity(ctx: unknown): { cloudId: string; accountId: string; payload: unknown } | null {
  const c = ctx as { payload?: unknown; context?: { cloudId?: string; accountId?: string } };
  const cloudId = c.context?.cloudId;
  const accountId = c.context?.accountId;
  return cloudId && accountId ? { cloudId, accountId, payload: c.payload } : null;
}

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

resolver.define('searchMemory', async (ctx: unknown) => {
  const id = identity(ctx);
  if (!id) return { status: 'UNAUTHENTICATED', error: 'tenant context missing' };
  return searchMemoryCore(
    kvs as unknown as KvsLike,
    id.cloudId,
    id.accountId,
    (id.payload as { query?: unknown })?.query,
  );
});

resolver.define('memoryOverview', async (ctx: unknown) => {
  const id = identity(ctx);
  if (!id) return { status: 'UNAUTHENTICATED', error: 'tenant context missing' };
  return {
    status: 'OK',
    ...(await new MemoryService(kvs as unknown as KvsLike).overview(id.cloudId, id.accountId)),
  };
});

resolver.define('getDecisionTrace', async (ctx: unknown) => {
  const id = identity(ctx);
  if (!id) return { status: 'UNAUTHENTICATED', error: 'tenant context missing' };
  return decisionTraceCore(kvs as unknown as KvsLike, id.cloudId, id.payload);
});

resolver.define('replayDecisionTrace', async (ctx: unknown) => {
  const id = identity(ctx);
  if (!id) return { status: 'UNAUTHENTICATED', error: 'tenant context missing' };
  return replayTraceCore(kvs as unknown as KvsLike, id.cloudId, id.accountId, id.payload);
});

// Decision Experiments, Knowledge Continuity and Case Rooms (src/resolvers/labs.ts).
registerLabsResolvers(resolver, resilientProductionJiraFetcher);
registerPassportResolvers(resolver);
registerResolutionResolvers(resolver, RESOLUTION_WIRING);
registerOsResolvers(resolver, {
  investigate: (t, u, key, onEvidence) => investigateIssueCore(t, u, key, { onEvidence }),
  prepare: (t, u, p) => prepareProposalCore(t, u, p),
  verifyAudit: (t) => verifyAuditChainCore(t),
});

export const handler = resolver.getDefinitions();
