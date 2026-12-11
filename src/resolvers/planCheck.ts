/**
 * Plan check service: the Forge side of `core/planCheck`.
 *
 * Reads the issue's record as the invoking user (the same reads as a full
 * investigation), turns the submitted plan into one sanitized, PII-redacted
 * evidence record, runs the deterministic check and records the run in the
 * tenant's audit ledger. The plan text itself is not stored: the ledger keeps
 * its digest and the verdict.
 */
import { kvs } from '@forge/kvs';
import type Resolver from '@forge/resolver';
import { z } from 'zod';
import { buildPlanEvidence, checkPlan, planCheckReceipt } from '../core/planCheck';
import { digestPayload } from '../core/digest';
import { consumeRateLimitToken, type RateLimitStore } from '../core/rateLimit';
import { JiraAdapter } from '../integrations/jira';
import { LabsService } from '../labs/service';
import { recordAuditEvent, type AuditSink } from '../audit/auditLog';
import { KvsAuditRepository, type AuditSinkLike } from '../storage/auditStore';
import type { KvsLike } from '../storage/caseStore';
import type { JiraFetcher } from '../integrations/jira';
import type { ConfluenceFetcher } from '../integrations/confluence';
import { readIssueRecord } from './record';

/** Long enough for a full agent plan or PR description; short enough to bound the check. */
export const MAX_PLAN_CHARS = 20_000;

export const planCheckInputSchema = z.object({
  issueKey: z.string().regex(/^[A-Z][A-Z0-9]*-\d+$/, 'valid Jira issue key required'),
  plan: z.string().trim().min(1, 'a plan to check is required').max(MAX_PLAN_CHARS, 'plan is too long'),
});

export interface PlanCheckDeps {
  /** Jira transport, read as the invoking user. Required: there is no anonymous default. */
  jiraFetcher: JiraFetcher;
  /** Confluence transport; `null` on a site without Confluence. */
  confluenceFetcher: ConfluenceFetcher | null;
  kvs?: KvsLike & AuditSinkLike;
  auditSink?: AuditSink;
  actorKind?: 'human' | 'agent';
  now?: () => Date;
}

export async function checkPlanCore(cloudId: string, userId: string, input: unknown, deps: PlanCheckDeps) {
  const parsed = planCheckInputSchema.safeParse(input);
  if (!parsed.success) {
    return { status: 'INVALID_INPUT' as const, error: parsed.error.issues[0]?.message ?? 'invalid input' };
  }
  const { issueKey, plan } = parsed.data;
  const kvsClient = (deps.kvs ?? kvs) as KvsLike & AuditSinkLike;
  const now = deps.now?.() ?? new Date();

  // Each check reads the issue's whole record: rate-limited like an analysis.
  const rl = await consumeRateLimitToken({
    store: kvsClient as unknown as RateLimitStore,
    tenantId: cloudId,
    userId,
    action: 'plan_check',
    clock: { now: () => now.getTime() },
  });
  if (!rl.allowed) {
    return {
      status: 'RATE_LIMITED' as const,
      error: `rate limit exceeded — retry in ${rl.retryAfterSeconds}s`,
      retryAfterSeconds: rl.retryAfterSeconds,
    };
  }

  const auditSink: AuditSink = deps.auditSink ?? new KvsAuditRepository(kvsClient);
  const audit = async (result: 'success' | 'failure', detail: string, linked: string[], planDigest: string) =>
    recordAuditEvent(
      auditSink,
      {
        tenantId: cloudId,
        actor: deps.actorKind === 'agent' ? `agent:${userId}` : userId,
        action: 'plan_check',
        target: issueKey,
        result,
        linkedEvidenceIds: linked,
        requestFingerprint: await digestPayload({ action: 'plan_check', issueKey, planDigest, detail }),
      },
      now,
    ).catch(() => undefined);

  const built = await buildPlanEvidence(cloudId, userId, plan, now.toISOString());
  try {
    const labs = new LabsService({ kvs: kvsClient, audit: auditSink });
    const adapter = new JiraAdapter(deps.jiraFetcher);
    const record = await readIssueRecord(cloudId, userId, issueKey, adapter, deps.confluenceFetcher, labs);
    const result = checkPlan({ tenantId: cloudId, plan: built.evidence, record: record.evidence, now });
    const receipt = await planCheckReceipt(built.evidence, record.evidence, result);
    const citations = new Map(record.built.map((b) => [b.evidence.id, b.citation]));
    const cite = (id: string) => citations.get(id) ?? id;

    await audit(
      'success',
      result.verdict,
      [...new Set(result.conflicts.map((c) => c.decisionEvidenceId))],
      built.evidence.contentDigest,
    );
    return {
      status: 'OK' as const,
      issue: { key: record.issue.key, summary: record.issue.summary, status: record.issue.status },
      verdict: result.verdict,
      uncheckedReason: result.uncheckedReason,
      summary: result.summary,
      receipt,
      conflicts: result.conflicts.map((c) => ({ ...c, citation: cite(c.decisionEvidenceId) })),
      followed: result.followed.map((f) => ({ ...f, citation: cite(f.decisionEvidenceId) })),
      unchecked: result.unchecked,
      exceptions: result.exceptions,
      disputes: result.disputes.map((d) => ({ ...d, citations: d.evidenceIds.map(cite) })),
      counts: result.counts,
      plan: { injectionFlags: built.injectionFlags, piiRedacted: built.piiRedacted },
      sources: {
        linkedIssues: record.context.linkedIssues.map(({ issue, relation }) => ({
          key: issue.key,
          relation,
        })),
        confluencePages: record.context.pages.map((pg) => ({ id: pg.id, title: pg.title })),
        skipped: record.context.skipped,
      },
      checkedAt: result.checkedAt,
    };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'record unavailable';
    await audit('failure', error, [], built.evidence.contentDigest);
    // A record that cannot be read is never a pass.
    return { status: 'ANALYSIS_FAILED' as const, verdict: 'UNCHECKED' as const, error };
  }
}

type Ctx = { payload?: unknown; context?: { cloudId?: string; accountId?: string } };

export function registerPlanCheckResolvers(
  resolver: Resolver,
  transports: Pick<PlanCheckDeps, 'jiraFetcher' | 'confluenceFetcher'>,
): void {
  resolver.define('checkPlan', async ({ payload, context }: Ctx) => {
    const cloudId = context?.cloudId;
    const accountId = context?.accountId;
    if (!cloudId || !accountId) return { status: 'UNAUTHENTICATED', error: 'tenant context missing' };
    return checkPlanCore(cloudId, accountId, payload, transports);
  });
}
