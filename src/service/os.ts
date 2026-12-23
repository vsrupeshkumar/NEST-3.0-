/**
 * Wiring for the operating loop.
 *
 * The loop runs the product's existing pipeline: analysis, certificates and
 * proposals are the same functions the UI calls, and every source is
 * re-checked with the caller's own `readable` check, so the loop can never
 * see more than the person who asked.
 */
import type { EvidenceRecord, Finding, Proposition } from '../core/types';
import { KvsAuditRepository, type AuditSinkLike } from '../storage/auditStore';
import { LabsService } from '../labs/service';
import type { OsDeps, AnalysisOutcome } from '../os/skills';
import type { OsKvs } from '../os/store';
import { consumeRateLimitToken, type RateLimitStore } from '../core/rateLimit';

/** The product functions the loop reuses, passed in to avoid an import cycle. */
export interface OsCore {
  investigate(
    cloudId: string,
    user: string,
    issueKey: string,
    onEvidence: (e: EvidenceRecord[], p: Proposition[], a: Record<string, string | null>) => void,
  ): Promise<{
    status: string;
    error?: string;
    caseId?: string;
    findings?: Finding[];
    sources?: { skipped?: Array<{ source: string; id: string; reason: string }> };
  }>;
  prepare(
    cloudId: string,
    user: string,
    payload: unknown,
  ): Promise<{ status: string; proposalId?: string; error?: string }>;
  verifyAudit(cloudId: string): Promise<{ valid: boolean; eventCount: number }>;
}

/** GET with retries on 429/503: exponential backoff with full jitter, honoring Retry-After (max 2 retries). */
export async function withBackoff(
  call: () => Promise<{ ok: boolean; status: number; headers?: { get(n: string): string | null } }>,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  random: () => number = Math.random,
) {
  for (let attempt = 0; ; attempt++) {
    const r = await call();
    if (![429, 503].includes(r.status) || attempt >= 2) return r;
    const retryAfter = Number(r.headers?.get('retry-after'));
    const base = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 500 * 2 ** attempt;
    await sleep(Math.min(5000, base) * (0.5 + random() / 2));
  }
}

/**
 * Which source object ids the CURRENT user can read, checked as that user.
 * One check per underlying issue/page, not per comment. Every source is
 * checked (no silent cap), at most 6 at a time, against a tenant-wide read
 * budget shared by every user on the site. A check that fails, or a spent
 * budget, withholds the source (fail closed); callers report withheld counts.
 * Shared by the operating loop and the Context Passport.
 */
export async function readableSourceIds(
  store: OsKvs,
  tenantId: string,
  ids: string[],
  readable: (id: string) => Promise<boolean>,
): Promise<Set<string>> {
  const root = (id: string) => (/^confluence:page:\d+$/.test(id) ? id : id.split(':')[0]!);
  const roots = [...new Set(ids.map(root))];
  const ok = new Set<string>();
  for (let i = 0; i < roots.length; i += 6) {
    // Tokens are taken one at a time (the bucket is read-modify-write), then up to 6 checks run at once.
    const batch: string[] = [];
    for (const r of roots.slice(i, i + 6)) {
      const budget = await consumeRateLimitToken({
        store: store as unknown as RateLimitStore,
        tenantId,
        userId: '__tenant__',
        action: 'tenantRead',
        clock: { now: () => Date.now() },
      });
      if (budget.allowed) batch.push(r);
    }
    await Promise.all(batch.map(async (r) => (await readable(r)) && ok.add(r)));
  }
  return new Set(ids.filter((id) => ok.has(root(id))));
}

/** Live deps: every read re-checked for the user, every write through the existing gated path. */
export function osDeps(core: OsCore, store: OsKvs, readable: (id: string) => Promise<boolean>): OsDeps {
  const labs = new LabsService({
    kvs: store,
    audit: new KvsAuditRepository(store as unknown as AuditSinkLike),
  });
  return {
    async analyzeIssue(tenantId, user, issueKey): Promise<AnalysisOutcome> {
      let captured: {
        evidence: EvidenceRecord[];
        propositions: Proposition[];
        authors: Record<string, string | null>;
      } = {
        evidence: [],
        propositions: [],
        authors: {},
      };
      const r = await core.investigate(tenantId, user, issueKey, (evidence, propositions, authors) => {
        captured = { evidence, propositions, authors };
      });
      return {
        status: r.status,
        ...(r.error ? { error: r.error } : {}),
        ...(r.caseId ? { caseId: r.caseId } : {}),
        findings: r.findings ?? [],
        ...captured,
        skipped: r.sources?.skipped ?? [],
      };
    },
    findings: (t) => labs.findings(t),
    async certificate(t, findingId) {
      return (await labs.certificate(t, findingId))?.certificate ?? null;
    },
    prepareProposal: (t, u, input) => core.prepare(t, u, { ...input, operation: 'add_decision_reference' }),
    async proposalExists(t, id) {
      return !!(await store.get(`proposal:${t}:${id}`));
    },
    verifyAudit: (t) => core.verifyAudit(t),
    flagDebt: (t) => labs.flagDebt(t),
    canRead: (tenantId, _u, ids) => readableSourceIds(store, tenantId, ids, readable),
  };
}
