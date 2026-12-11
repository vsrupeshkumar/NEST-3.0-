/**
 * A self-contained resolution court (0.10.0): an in-memory Jira + Confluence
 * site, an in-memory KVS and the REAL analysis, ruling, approval, execution
 * and re-hearing code over them. The browser sandbox and the resolution
 * benchmark both run on this, so what they show is what production does.
 *
 * The analysis here is the production pipeline minus memory and labs side
 * effects: the same evidence builder (via ResolutionService.gather), the same
 * normalizer, the same analyze() and the same persisted finding/case shapes.
 */
import { analyze, type AnalysisResult } from '../core/contradiction';
import { decideProposal } from '../core/execution';
import { normalizeAll } from '../core/normalizer';
import type { Finding } from '../core/types';
import { KvsCaseRepository, type CaseRecord, type KvsLike } from '../storage/caseStore';
import type { AuditSinkLike } from '../storage/auditStore';
import { KvsProposalRepository } from '../storage/proposalStore';
import { MemorySite } from './memorySite';
import { ResolutionService } from './service';
import { publicMessage } from '../security/guard';

/** A tiny in-memory KVS with the query surface the repositories use. */
export class MemoryKvs implements KvsLike {
  readonly data = new Map<string, unknown>();
  async set(key: string, value: unknown, options?: { keyPolicy?: string }) {
    if (options?.keyPolicy === 'FAIL_IF_EXISTS' && this.data.has(key)) throw new Error('KEY_ALREADY_EXISTS');
    this.data.set(key, structuredClone(value));
    return value;
  }
  async get(key: string) {
    const v = this.data.get(key);
    return v === undefined ? undefined : structuredClone(v);
  }
  async delete(key: string) {
    return this.data.delete(key);
  }
  query() {
    let prefix = '';
    const data = this.data;
    const q = {
      where(_p: 'key', c: { beginsWith?: string }) {
        prefix = c.beginsWith ?? '';
        return q;
      },
      cursor(_c?: string) {
        return q;
      },
      limit(_n?: number) {
        return q;
      },
      async getMany<T = unknown>() {
        return {
          results: [...data.entries()]
            .filter(([k]) => k.startsWith(prefix))
            .map(([key, value]) => ({ key, value: structuredClone(value) as T })),
          nextCursor: undefined,
        };
      },
    };
    return q as never;
  }
}

const SEVERITY = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;

/** Analyze an issue on the given site and persist findings + case like production. */
export async function analyzeAndStore(
  svc: ResolutionService,
  kvs: KvsLike,
  tenantId: string,
  userId: string,
  issueKey: string,
): Promise<{ result: AnalysisResult; caseId: string | null; unreadable: string[] }> {
  const gathered = await svc.gather(tenantId, userId, issueKey);
  const evidence = gathered.evidence;
  const result = analyze({
    tenantId,
    evidence,
    propositions: normalizeAll(evidence),
    affectedWork: [{ type: 'jira_issue', key: issueKey }],
  });
  const meaningful =
    result.status === 'VERIFIED_CONTRADICTION' || result.status === 'POTENTIAL_CONTRADICTION';
  if (!meaningful || result.findings.length === 0)
    return { result, caseId: null, unreadable: gathered.unreadable };
  for (const f of result.findings) await kvs.set(`finding:${tenantId}:${f.findingId}`, f);
  const caseId = `case-${issueKey.toLowerCase()}`;
  const repo = new KvsCaseRepository(kvs);
  const existing = await repo.get(tenantId, caseId);
  const now = new Date().toISOString();
  const severity = result.findings.reduce<CaseRecord['severity']>(
    (max, f) => (SEVERITY.indexOf(f.severity) > SEVERITY.indexOf(max) ? f.severity : max),
    'LOW',
  );
  await repo.put({
    caseId,
    tenantId,
    title: `${issueKey}: ${result.findings.length} contradiction finding(s)`,
    status: result.status,
    severity,
    findingIds: [...new Set([...(existing?.findingIds ?? []), ...result.findings.map((f) => f.findingId)])],
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    owner: userId,
  });
  return { result, caseId, unreadable: gathered.unreadable };
}

export const COURT_TENANT = '00000000-0000-4000-8000-00000000c0de';

export interface CourtOptions {
  clock?: () => Date;
}

/** One court: a site, a store and the service, with the scripted world events. */
export class ResolutionCourt {
  readonly site: MemorySite;
  readonly kvs = new MemoryKvs();
  readonly svc: ResolutionService;
  readonly tenantId = COURT_TENANT;
  private readonly clock: () => Date;

  constructor(opts: CourtOptions = {}) {
    let t = Date.parse('2026-12-01T09:00:00Z');
    this.clock = opts.clock ?? (() => new Date((t += 60_000)));
    this.site = new MemorySite(this.clock);
    this.svc = new ResolutionService({
      kvs: this.kvs as unknown as KvsLike & AuditSinkLike,
      jira: this.site.jira,
      confluence: this.site.confluence,
      clock: this.clock,
    });
  }

  analyze(userId: string, issueKey: string) {
    return analyzeAndStore(this.svc, this.kvs, this.tenantId, userId, issueKey);
  }

  async findings(caseId: string): Promise<Finding[]> {
    const rec = await new KvsCaseRepository(this.kvs).get(this.tenantId, caseId);
    const out: Finding[] = [];
    for (const id of rec?.findingIds ?? []) {
      const f = (await this.kvs.get(`finding:${this.tenantId}:${id}`)) as Finding | undefined;
      if (f) out.push(f);
    }
    return out;
  }

  /** A second person approves (or rejects) a pending ruling. */
  async decide(proposalId: string, approverId: string, decision: 'approve' | 'reject', rationale?: string) {
    const repo = new KvsProposalRepository(this.kvs);
    const p = await repo.get(this.tenantId, proposalId);
    if (!p) return { status: 'NOT_FOUND' as const, error: 'proposal not found' };
    try {
      const updated = decideProposal({
        proposal: p,
        decision,
        approverUserId: approverId,
        now: this.clock(),
        rationale: rationale ?? null,
      });
      await repo.put(updated);
      return { status: 'OK' as const, proposal: updated };
    } catch (err) {
      return {
        status: 'DECISION_REJECTED' as const,
        error: publicMessage(err, 'refused', 'resolution.court'),
      };
    }
  }

  /** The Jira trigger fired for this issue: every applied ruling on it is due. */
  touched(issueKey: string) {
    return this.svc.markDue(this.tenantId, issueKey);
  }
}

// ---------------------------------------------------------------------------
// The demo docket (sandbox): one decision page, one issue that drifted from it.
// ---------------------------------------------------------------------------

export const DEMO_ISSUE = 'DOC-9';
export const DEMO_RULE = 'Data exports require security approval.';
export const DEMO_DRIFT = 'Data exports do not require security approval.';

export function demoCourt(opts: CourtOptions = {}): ResolutionCourt {
  const court = new ResolutionCourt(opts);
  court.site.addPage({
    id: '7001',
    title: 'Decision: export controls',
    text: `Decision record. ${DEMO_RULE} Owner: Security.`,
    updatedAt: '2026-10-14T00:00:00Z',
  });
  court.site.addIssue({
    key: DEMO_ISSUE,
    summary: 'Ship the bulk export endpoint',
    description: `Add a bulk export endpoint for admins. ${DEMO_DRIFT}`,
    pages: ['7001'],
  });
  court.site.addComment(
    DEMO_ISSUE,
    'Sounds good, shipping the export endpoint this sprint.',
    'Sam (developer)',
  );
  return court;
}

/** Scripted world events the sandbox can trigger, each a real change to the site. */
export const demoEvents = {
  /** A teammate re-states the overruled claim in a new comment. */
  reassert(court: ResolutionCourt, issueKey = DEMO_ISSUE) {
    court.site.addComment(issueKey, `Reminder: ${DEMO_DRIFT.toLowerCase()}`, 'Alex (teammate)');
    return court.touched(issueKey);
  },
  /** Someone edits the decision page (after an approval, this makes it stale). */
  editDecisionPage(court: ResolutionCourt, pageId = '7001') {
    const page = court.site.pages.get(pageId);
    if (!page) return false;
    page.text = `${page.text} Reviewed again this week.`;
    page.updatedAt = new Date().toISOString();
    return true;
  },
  /** The reader loses access to the decision page. */
  restrictDecisionPage(court: ResolutionCourt, pageId = '7001', restricted = true) {
    const page = court.site.pages.get(pageId);
    if (page) page.restricted = restricted;
    return !!page;
  },
};
