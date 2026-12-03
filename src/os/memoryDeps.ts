/**
 * OsDeps over an in-memory corpus, for tests, evaluation and the browser
 * sandbox. Nothing is canned: every call runs the real pipeline (sanitize →
 * PII redaction → normalize → analyze → certify → draft proposal → audit) over
 * the corpus text. Only the transport differs from Forge.
 */
import { analyze } from '../core/contradiction';
import { normalizeAll } from '../core/normalizer';
import { certifyFindings, type VerdictCertificate } from '../core/certificate';
import { draftProposal } from '../core/remediation';
import { scanFlagDebt } from '../core/flagDebt';
import { recordAuditEvent, verifyAuditChain, type AuditSink } from '../audit/auditLog';
import { sanitizeUntrusted } from '../security/injection';
import { redactPii } from '../security/pii';
import type { EvidenceRecord, Finding } from '../core/types';
import type { OsDeps } from './skills';
import type { OsKvs } from './store';
import { scan } from './store';

export interface CorpusIssue {
  evidence: EvidenceRecord[];
  authors: Record<string, string | null>;
  /** Sources this user cannot read (permission simulation for tests). */
  restrictedFor?: Record<string, string[]>;
}

export function memoryDeps(opts: {
  kvs: OsKvs;
  audit: AuditSink;
  corpus: Record<string, CorpusIssue>;
  /** Test seam: make the next N analyses fail (transient outage). */
  failNext?: { count: number };
  /** Injected clock (deterministic tests and replay). */
  now?: () => Date;
}): OsDeps {
  const { kvs, audit, corpus } = opts;
  const now = opts.now ?? (() => new Date());
  return {
    async analyzeIssue(tenantId, user, issueKey) {
      if (opts.failNext && opts.failNext.count > 0) {
        opts.failNext.count -= 1;
        return {
          status: 'ANALYSIS_FAILED',
          error: 'source temporarily unavailable',
          findings: [],
          evidence: [],
          propositions: [],
          authors: {},
          skipped: [],
        };
      }
      const issue = corpus[issueKey];
      if (!issue)
        return {
          status: 'ANALYSIS_FAILED',
          error: `${issueKey} is not in this corpus`,
          findings: [],
          evidence: [],
          propositions: [],
          authors: {},
          skipped: [],
        };
      const hidden = new Set(issue.restrictedFor?.[user] ?? []);
      const evidence = issue.evidence
        .filter((e) => !hidden.has(e.sourceObjectId))
        .map((e) => ({
          ...e,
          tenantId,
          extractedText: redactPii(sanitizeUntrusted(e.extractedText, e.sourceObjectId).safeText, tenantId)
            .text,
        }));
      const propositions = normalizeAll(evidence);
      const latest = evidence.reduce(
        (m, e) => (e.observedAt > m ? e.observedAt : m),
        evidence[0]?.observedAt ?? '',
      );
      const result = analyze({
        tenantId,
        evidence,
        propositions,
        affectedWork: [{ type: 'jira_issue', key: issueKey }],
        ...(latest ? { now: new Date(latest) } : {}),
      });
      const caseId = result.findings.length ? `case-${issueKey.toLowerCase()}` : undefined;
      for (const f of result.findings) await kvs.set(`finding:${tenantId}:${f.findingId}`, f);
      for (const c of await certifyFindings(result.findings, propositions, evidence))
        await kvs.set(`cert:${tenantId}:${c.findingId}`, c);
      if (caseId)
        await kvs.set(`case:${tenantId}:${caseId}`, {
          caseId,
          tenantId,
          findingIds: result.findings.map((f) => f.findingId),
        });
      await recordAuditEvent(
        audit,
        {
          tenantId,
          actor: user,
          action: 'analysis_run',
          target: issueKey,
          result: 'success',
          linkedEvidenceIds: evidence.map((e) => e.id),
          requestFingerprint: `os-${issueKey}-${now().getTime()}`,
        },
        now(),
      );
      return {
        status: result.status,
        ...(caseId ? { caseId } : {}),
        findings: result.findings,
        evidence,
        propositions,
        authors: issue.authors,
        skipped: [...hidden].map((id) => ({ source: 'jira', id, reason: 'not readable for this user' })),
      };
    },
    async findings(tenantId) {
      return (await scan<Finding>(kvs, `finding:${tenantId}:`))
        .map((r) => r.value)
        .filter((f) => f.tenantId === tenantId);
    },
    async certificate(tenantId, findingId) {
      return ((await kvs.get(`cert:${tenantId}:${findingId}`)) as VerdictCertificate | undefined) ?? null;
    },
    async prepareProposal(tenantId, user, input) {
      const finding = (await kvs.get(`finding:${tenantId}:${input.findingId}`)) as Finding | undefined;
      const c = await kvs.get(`case:${tenantId}:${input.caseId}`);
      if (!finding || !c) return { status: 'NOT_FOUND', error: 'case or finding not found' };
      const draft = await draftProposal({
        tenantId,
        caseId: input.caseId,
        finding,
        operation: 'add_decision_reference',
        expectedChange: `Proposed by the operating loop for ${input.caseId}`,
        actor: user,
        now: now(),
      });
      const proposal = { ...draft.proposal, state: 'PENDING_APPROVAL' as const, binding: null };
      await kvs.set(`proposal:${tenantId}:${proposal.id}`, proposal);
      await recordAuditEvent(
        audit,
        {
          tenantId,
          actor: user,
          action: 'prepare_remediation',
          target: proposal.id,
          result: 'success',
          linkedEvidenceIds: proposal.supportingFindingIds,
          requestFingerprint: proposal.payloadDigest,
        },
        now(),
      );
      return { status: 'OK', proposalId: proposal.id };
    },
    async proposalExists(tenantId, proposalId) {
      return !!(await kvs.get(`proposal:${tenantId}:${proposalId}`));
    },
    async verifyAudit(tenantId) {
      const events = await audit.readAll(tenantId);
      return { valid: await verifyAuditChain(audit, tenantId), eventCount: events.length };
    },
    async flagDebt() {
      return scanFlagDebt([]);
    },
    async canRead(_tenantId, user, ids) {
      const hidden = new Set(Object.values(corpus).flatMap((i) => i.restrictedFor?.[user] ?? []));
      return new Set(ids.filter((id) => !hidden.has(id)));
    },
  };
}
