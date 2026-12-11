/**
 * Forge wiring for the operating loop.
 *
 * The loop runs the product's existing pipeline: analysis, certificates and
 * proposals are the same functions the UI calls, and every Jira and
 * Confluence read goes through `asUser`, so the loop can never see more than
 * the person who asked. Governance controls need Jira's ADMINISTER
 * permission for the caller, checked on every call.
 */
import { kvs } from '@forge/kvs';
import type Resolver from '@forge/resolver';
import api, { assumeTrustedRoute } from '@forge/api';
import type { EvidenceRecord, Finding, Proposition } from '../core/types';
import { KvsAuditRepository, type AuditSinkLike } from '../storage/auditStore';
import { LabsService } from '../labs/service';
import { osService } from '../os/service';
import type { OsDeps, AnalysisOutcome } from '../os/skills';
import type { OsKvs } from '../os/store';
import { InMemoryOsKvs } from '../os/memoryKvs';
import { consumeRateLimitToken, type RateLimitStore } from '../core/rateLimit';
import { publicMessage } from '../security/guard';

type Ctx = { payload?: unknown; context?: { cloudId?: string; accountId?: string } };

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

/** Can the user read this Jira issue / Confluence page right now (asUser)? */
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

export async function sourceReadable(id: string): Promise<boolean> {
  try {
    const page = /^confluence:page:(\d{1,20})$/.exec(id);
    if (page) {
      const r = await withBackoff(() =>
        api.asUser().requestConfluence(assumeTrustedRoute(`/wiki/api/v2/pages/${page[1]}`)),
      );
      return r.ok;
    }
    const issue = /^([A-Z][A-Z0-9]{0,9}-\d{1,7})(?::|$)/.exec(id);
    if (!issue) return false;
    const r = await withBackoff(() =>
      api.asUser().requestJira(assumeTrustedRoute(`/rest/api/3/issue/${issue[1]}?fields=summary`)),
    );
    return r.ok;
  } catch {
    return false;
  }
}

export async function jiraAdmin(): Promise<boolean> {
  try {
    const r = await api
      .asUser()
      .requestJira(assumeTrustedRoute('/rest/api/3/mypermissions?permissions=ADMINISTER'));
    if (!r.ok) return false;
    const body = (await r.json()) as { permissions?: { ADMINISTER?: { havePermission?: boolean } } };
    return body.permissions?.ADMINISTER?.havePermission === true;
  } catch {
    return false;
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
  readable: (id: string) => Promise<boolean> = sourceReadable,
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

/** Live deps: every read as the user, every write through the existing gated path. */
export function forgeOsDeps(core: OsCore, store: OsKvs, readable = sourceReadable): OsDeps {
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

export function registerOsResolvers(resolver: Resolver, core: OsCore): void {
  const store = kvs as unknown as OsKvs;
  const svc = () =>
    osService({
      kvs: store,
      audit: new KvsAuditRepository(store as unknown as AuditSinkLike),
      deps: forgeOsDeps(core, store),
      isAdmin: () => jiraAdmin(),
      // The evaluation suite never touches tenant data: it runs on the fictional corpus in memory.
      evalStore: () => {
        const m = new InMemoryOsKvs();
        return { kvs: m, audit: new KvsAuditRepository(m as unknown as AuditSinkLike) };
      },
    });
  const on = (
    name: string,
    fn: (s: ReturnType<typeof svc>, t: string, u: string, p: unknown) => Promise<unknown>,
  ) =>
    resolver.define(name, async (ctx: unknown) => {
      const c = ctx as Ctx;
      const t = c.context?.cloudId;
      const u = c.context?.accountId;
      if (!t || !u) return { status: 'UNAUTHENTICATED', error: 'tenant context missing' };
      try {
        return await fn(svc(), t, u, c.payload);
      } catch (e) {
        return { status: 'FAILED', error: publicMessage(e, 'operating loop error', name, c.context) };
      }
    });
  on('osParseIntent', (s, t, u, p) => s.parse(t, u, p));
  on('osStart', (s, t, u, p) => s.start(t, u, p));
  on('osAdvance', (s, t, u, p) => s.advance(t, u, p));
  on('osApprove', (s, t, u, p) => s.approve(t, u, p));
  on('osCancel', (s, t, u, p) => s.cancel(t, u, p));
  on('osComment', (s, t, u, p) => s.comment(t, u, p));
  on('osAssign', (s, t, u, p) => s.assign(t, u, p));
  on('osGetRun', (s, t, u, p) => s.get(t, u, p));
  on('osEvents', (s, t, u, p) => s.events(t, u, p));
  on('osStorage', (s, t, u) => s.storage(t, u));
  on('osPurge', (s, t, u, p) => s.purge(t, u, p));
  on('osListRuns', (s, t) => s.list(t));
  on('osMetrics', (s, t) => s.metrics(t));
  on('osExportTrace', (s, t, u, p) => s.trace(t, u, p));
  on('osGraph', (s, t, u, p) => s.graph(t, u, p));
  on('osCorrectFact', (s, t, u, p) => s.correctFact(t, u, p));
  on('osForgetSource', (s, t, u, p) => s.forget(t, u, p));
  on('osGovernance', (s, t, u) => s.governance(t, u));
  on('osKillSwitch', (s, t, u, p) => s.setKillSwitch(t, u, p));
  on('osPutCapability', (s, t, u, p) => s.putCapability(t, u, p));
  on('osEvaluateCapability', (s, t, u, p) => s.evaluateCapability(t, u, p));
}
