/**
 * Closed-loop resolution service (0.10.0).
 *
 *   detect → rule (a person) → approve (a second person, bound to the exact
 *   change AND the evidence) → fresh read before the write → apply →
 *   read back the write → re-hear the original question → resolved / pending
 *   / still conflicting / reopened / cannot confirm
 *
 * Every source is read through the injected fetchers as the requesting user
 * (production: asUser; sandbox, benchmark and tests: an in-memory site), with
 * the same evidence builder the analysis uses. Unreadable sources are carried
 * as unreadable — never dropped, never guessed.
 */
import { executeProposal, type ExecutionOutcome } from '../core/execution';
import { digestPayload, sha256Hex } from '../core/digest';
import { isValidFinding } from '../core/findingValidation';
import { normalizeAll } from '../core/normalizer';
import { rehear, type ResolutionCertificate } from '../core/rehearing';
import {
  authenticateNotices,
  buildRuling,
  claimsOnQuestion,
  evidenceFingerprint,
  fingerprintChanges,
  rulingNoticeText,
  rulingOptions,
  RulingError,
  type ClaimRef,
  type Question,
  type RulingAction,
  type RulingKind,
} from '../core/ruling';
import type { EvidenceRecord, Finding, RemediationProposal } from '../core/types';
import { verifyExecutionOutcome } from '../core/verification';
import { recordAuditEvent, type AuditSink } from '../audit/auditLog';
import { ConfluenceAdapter, type ConfluenceFetcher } from '../integrations/confluence';
import { gatherIssueContext } from '../integrations/context';
import { buildContextEvidence, buildIssueEvidence } from '../integrations/evidence';
import { JiraAdapter, type JiraFetcher } from '../integrations/jira';
import { MemoryService } from '../memory/service';
import { KvsAuditRepository, type AuditSinkLike } from '../storage/auditStore';
import { KvsCaseRepository, type KvsLike } from '../storage/caseStore';
import { KvsProposalRepository } from '../storage/proposalStore';
import { KvsResolutionStore, type ResolutionRecord } from '../storage/resolutionStore';

export interface ResolutionDeps {
  kvs: KvsLike & AuditSinkLike;
  jira: JiraFetcher;
  /** null: no Confluence on this site. */
  confluence: ConfluenceFetcher | null;
  /** Fetcher used for the write read-back (production: the resilient one). */
  readBack?: JiraFetcher;
  audit?: AuditSink;
  /** Extra decision evidence for an issue (production: recorded experiment decisions). */
  extraEvidence?: (tenantId: string, issueKey: string, userId: string) => Promise<EvidenceRecord[]>;
  clock?: () => Date;
}

export interface Gathered {
  evidence: EvidenceRecord[];
  /** Source object ids / issue keys that exist but could not be read. */
  unreadable: string[];
}

export interface PrepareRulingInput {
  caseId: string;
  findingId: string;
  upheldSide: 0 | 1;
  kind: RulingKind;
  action: RulingAction;
  expiresAt?: string | null;
  rationale: string;
  replacement?: string | null;
}

export type ServiceResult<T> =
  ({ status: 'OK' } & T) | { status: 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN'; error: string };

export class ResolutionService {
  private readonly proposals: KvsProposalRepository;
  private readonly store: KvsResolutionStore;
  private readonly audit: AuditSink;
  private readonly now: () => Date;

  constructor(private readonly deps: ResolutionDeps) {
    this.proposals = new KvsProposalRepository(deps.kvs);
    this.store = new KvsResolutionStore(deps.kvs);
    this.audit = deps.audit ?? new KvsAuditRepository(deps.kvs);
    this.now = deps.clock ?? (() => new Date());
  }

  /** Read the issue and its context exactly as the analysis does. */
  async gather(tenantId: string, userId: string, issueKey: string): Promise<Gathered> {
    const jira = new JiraAdapter(this.deps.jira);
    let issue;
    try {
      issue = await jira.getIssue(issueKey);
    } catch {
      return { evidence: [], unreadable: [issueKey] };
    }
    const context = await gatherIssueContext(
      issue,
      jira,
      this.deps.confluence ? new ConfluenceAdapter(this.deps.confluence) : null,
    );
    const built = [
      ...(await buildIssueEvidence(tenantId, userId, issue)),
      ...(await buildContextEvidence(tenantId, userId, context)),
    ];
    const extra = this.deps.extraEvidence
      ? await this.deps.extraEvidence(tenantId, issueKey, userId).catch(() => [])
      : [];
    return {
      evidence: [...built.map((b) => b.evidence), ...extra],
      unreadable: context.skipped.map((s) => (s.source === 'confluence' ? `confluence:page:${s.id}` : s.id)),
    };
  }

  /** Current evidence with authenticated ruling notices set aside, normalized. */
  private async claimsView(tenantId: string, userId: string, issueKey: string) {
    const gathered = await this.gather(tenantId, userId, issueKey);
    const auth = await authenticateNotices(gathered.evidence, await this.store.notices(tenantId));
    const evidence = gathered.evidence.filter((e) => !auth.authentic.has(e.id));
    return { ...gathered, evidence, propositions: normalizeAll(evidence) };
  }

  private async loadFinding(tenantId: string, findingId: string): Promise<Finding | null> {
    const v = await this.deps.kvs.get(`finding:${tenantId}:${findingId}`);
    return isValidFinding(v) && v.tenantId === tenantId ? (v as Finding) : null;
  }

  /** The finding's two sides, which one should stand and why, and every ruling made on it. */
  async options(tenantId: string, userId: string, findingId: string) {
    const finding = await this.loadFinding(tenantId, findingId);
    if (!finding) return { status: 'NOT_FOUND' as const, error: 'finding not found for this tenant' };
    const issueKey = finding.affectedWork[0]?.key;
    if (!issueKey) return { status: 'INVALID' as const, error: 'finding has no Jira issue' };
    const view = await this.claimsView(tenantId, userId, issueKey);
    try {
      const options = await rulingOptions({
        finding,
        evidence: view.evidence,
        propositions: view.propositions,
        issueKey,
      });
      const rulings = (await this.forIssue(tenantId, userId, issueKey, false)).filter(
        (r) => r.ruling.findingId === findingId,
      );
      return { status: 'OK' as const, issueKey, options, rulings, unreadable: view.unreadable };
    } catch (err) {
      if (err instanceof RulingError) return { status: 'INVALID' as const, error: err.message };
      throw err;
    }
  }

  /** A person rules; the ruling becomes a proposal awaiting a second person's approval. */
  async prepare(
    tenantId: string,
    userId: string,
    input: PrepareRulingInput,
  ): Promise<ServiceResult<{ proposal: RemediationProposal }>> {
    const finding = await this.loadFinding(tenantId, input.findingId);
    if (!finding) return { status: 'NOT_FOUND', error: 'finding not found for this tenant' };
    const kase = await new KvsCaseRepository(this.deps.kvs).get(tenantId, input.caseId);
    if (!kase || !kase.findingIds.includes(finding.findingId)) {
      return { status: 'NOT_FOUND', error: 'case not found for this finding' };
    }
    const issueKey = finding.affectedWork[0]?.key;
    if (!issueKey) return { status: 'INVALID', error: 'finding has no Jira issue' };
    const view = await this.claimsView(tenantId, userId, issueKey);
    const now = this.now();
    let ruling;
    try {
      ruling = await buildRuling({
        tenantId,
        issueKey,
        caseId: input.caseId,
        finding,
        evidence: view.evidence,
        propositions: view.propositions,
        upheldSide: input.upheldSide,
        kind: input.kind,
        action: input.action,
        expiresAt: input.expiresAt ?? null,
        rationale: input.rationale,
        replacement: input.replacement ?? null,
        ruledBy: userId,
        now,
      });
    } catch (err) {
      if (err instanceof RulingError) return { status: 'INVALID', error: err.message };
      throw err;
    }
    const claims = await claimsOnQuestion(ruling.question, view.evidence, view.propositions, issueKey);
    const fingerprint = await evidenceFingerprint(claims);
    const expectedChange =
      ruling.kind === 'exception'
        ? `Record a time-boxed exception until ${ruling.expiresAt}: "${ruling.overruled[0]!.statement}" may stand against "${ruling.ruled.statement}"`
        : ruling.action === 'correct_requirement'
          ? `Correct the ${issueKey} requirement to "${ruling.correction!.replace}" and record the ruling`
          : `Record the ruling that "${ruling.ruled.statement}" stands; ${ruling.overruled.length} claim(s) overruled`;
    const payload = {
      operation: ruling.action,
      target: issueKey,
      caseId: input.caseId,
      findingIds: [finding.findingId],
      expectedChange,
      ruling,
      notice: rulingNoticeText(ruling),
      correction: ruling.correction,
      evidenceFingerprint: fingerprint,
      evidenceClaims: claims,
    };
    const proposal: RemediationProposal = {
      id: `prop_${input.caseId}_r${ruling.id.slice(4, 14)}`,
      tenantId,
      caseId: input.caseId,
      targetSystem: 'jira',
      target: issueKey,
      operation: ruling.action,
      expectedChange,
      payload,
      payloadDigest: await digestPayload(payload),
      supportingFindingIds: [finding.findingId],
      risk: ruling.action === 'correct_requirement' ? 'medium' : 'low',
      state: 'PENDING_APPROVAL',
      actor: userId,
      createdAt: now.toISOString(),
      binding: null,
      severity: finding.severity,
      verificationRequirements: [
        'a second person approves the exact ruling and change',
        'the cited sources are re-read before the write; a change refuses it',
        'the write is read back; the original question is then re-heard',
      ],
      ruling,
      evidenceFingerprint: fingerprint,
    };
    await this.proposals.put(proposal);
    await this.store.index(tenantId, issueKey, proposal.id);
    // Every Confluence page read for this issue, cited or not: an edit to any
    // of them can change the answer to the question.
    await this.store.indexPages(
      tenantId,
      issueKey,
      view.evidence.map((e) => e.sourceObjectId),
    );
    await this.record(tenantId, userId, 'ruling_prepared', proposal.id, 'success', [
      ruling.ruled.evidenceId,
      ...ruling.overruled.map((o) => o.evidenceId),
    ]);
    await new MemoryService(this.deps.kvs)
      .traceStep(tenantId, issueKey, {
        actor: userId,
        actorKind: 'human',
        kind: 'propose',
        summary: `Ruled "${ruling.ruled.statement}" current (${ruling.kind}, ${ruling.action}); ${ruling.overruled.length} claim(s) overruled. Awaiting a second person's approval.`,
        refs: [proposal.id, ruling.id],
      })
      .catch(() => undefined);
    return { status: 'OK', proposal };
  }

  /** Fresh read of the sources a ruling cites: fingerprint and what changed. */
  async freshCheck(tenantId: string, userId: string, proposal: RemediationProposal) {
    const ruling = proposal.ruling!;
    const view = await this.claimsView(tenantId, userId, ruling.issueKey);
    const now = await claimsOnQuestion(ruling.question, view.evidence, view.propositions, ruling.issueKey);
    const before = ((proposal.payload as { evidenceClaims?: ClaimRef[] })?.evidenceClaims ??
      []) as ClaimRef[];
    const changes = fingerprintChanges(before, now);
    // A cited source that cannot be read makes the fingerprint unknowable —
    // never "unchanged".
    const cited = new Set(before.map((c) => (c.living ? c.sourceObjectId : c.sourceObjectId.split(':')[0]!)));
    const blind = view.unreadable.filter((id) => cited.has(id));
    for (const id of blind) changes.push(`${id} could not be read`);
    const fingerprint = blind.length ? `unreadable:${blind.join(',')}` : await evidenceFingerprint(now);
    return { fingerprint, changes };
  }

  /**
   * Execute an approved ruling: fresh evidence check, the write, the write
   * read-back, then the re-hearing. Only the approver on record may execute.
   */
  async execute(tenantId: string, userId: string, proposalId: string) {
    const proposal = await this.proposals.get(tenantId, proposalId);
    if (!proposal || !proposal.ruling)
      return { status: 'NOT_FOUND' as const, error: 'ruling proposal not found' };
    // Refusals that change nothing: a wrong click must not burn the approval.
    if (proposal.state !== 'APPROVED') {
      return {
        status: 'INVALID' as const,
        error: `the ruling is ${proposal.state}; only an approved ruling can be applied`,
      };
    }
    if (proposal.binding?.approverUserId !== userId) {
      return { status: 'FORBIDDEN' as const, error: 'only the approver on record may apply this ruling' };
    }
    const evidenceCheck = await this.freshCheck(tenantId, userId, proposal);
    const outcome: ExecutionOutcome = await executeProposal({
      proposal,
      executorUserId: userId,
      executedDigests: await this.proposals.executedDigests(tenantId, proposal.id),
      now: this.now(),
      fetcher: this.deps.jira,
      evidenceCheck,
    });
    const updated: RemediationProposal = { ...proposal, state: outcome.state };
    if (outcome.code === 'EVIDENCE_CHANGED') {
      updated.staleEvidence = { checkedAt: this.now().toISOString(), changes: outcome.changes ?? [] };
      await this.record(tenantId, userId, 'proposal_evidence_changed', proposal.id, 'denied', [
        proposal.ruling.ruled.evidenceId,
      ]);
    }
    await this.proposals.put(updated);
    await this.record(
      tenantId,
      userId,
      'proposal_executed',
      proposal.id,
      outcome.state === 'EXECUTED' ? 'success' : 'failure',
      proposal.supportingFindingIds,
    );
    const memory = new MemoryService(this.deps.kvs);
    await memory
      .traceStep(tenantId, proposal.target, {
        actor: userId,
        actorKind: 'human',
        kind: 'execute',
        summary:
          outcome.code === 'EVIDENCE_CHANGED'
            ? `Refused ${proposal.id}: the evidence changed after approval. Nothing was written.`
            : `Applied ruling ${proposal.ruling.id} exactly as approved → ${outcome.state}.`,
        refs: [proposal.id],
        passed: outcome.state === 'EXECUTED',
      })
      .catch(() => undefined);
    if (outcome.state !== 'EXECUTED')
      return { status: 'OK' as const, outcome, proposal: updated, certificate: null };

    await this.proposals.recordExecutedDigest(tenantId, proposal.id, proposal.payloadDigest);
    updated.verification = await verifyExecutionOutcome({
      proposal: updated,
      resultRef: outcome.resultRef,
      fetcher: (this.deps.readBack ?? this.deps.jira) as never,
      now: this.now(),
    });
    await this.record(
      tenantId,
      userId,
      'proposal_verified',
      proposal.id,
      updated.verification.outcome === 'VERIFIED' ? 'success' : 'failure',
      proposal.supportingFindingIds,
    );
    await memory
      .traceStep(tenantId, proposal.target, {
        actor: 'contextcourt-engine',
        actorKind: 'engine',
        kind: 'readback',
        summary: `Write read back: ${updated.verification.outcome}. ${updated.verification.detail}. A landed write is not yet a resolution.`,
        refs: [proposal.id],
        passed: updated.verification.outcome === 'VERIFIED',
      })
      .catch(() => undefined);

    // Capture the notice exactly as it now reads as evidence: only that text
    // authenticates as this ruling's notice from here on.
    const marker = `[contextcourt:${proposal.id}]`;
    const gathered = await this.gather(tenantId, userId, proposal.target);
    const noticeEv = gathered.evidence.find((e) => e.extractedText.includes(marker));
    updated.noticeTextDigest = noticeEv ? await sha256Hex(noticeEv.extractedText) : null;
    if (updated.noticeTextDigest) {
      await this.store.addNotice(tenantId, {
        proposalId: proposal.id,
        noticeTextDigest: updated.noticeTextDigest,
      });
    }
    await this.proposals.put(updated);
    const certificate = await this.hear(tenantId, userId, updated, gathered);
    return {
      status: 'OK' as const,
      outcome,
      proposal: { ...updated, resolution: summary(certificate) },
      certificate,
    };
  }

  /** Re-hear an executed ruling now. */
  async rehear(tenantId: string, userId: string, proposalId: string) {
    const proposal = await this.proposals.get(tenantId, proposalId);
    if (!proposal || !proposal.ruling)
      return { status: 'NOT_FOUND' as const, error: 'ruling proposal not found' };
    if (proposal.state !== 'EXECUTED') {
      return {
        status: 'INVALID' as const,
        error: `the ruling is ${proposal.state}; only an applied ruling can be re-heard`,
      };
    }
    const certificate = await this.hear(tenantId, userId, proposal, null);
    return { status: 'OK' as const, certificate };
  }

  private async hear(
    tenantId: string,
    userId: string,
    proposal: RemediationProposal,
    gathered: Gathered | null,
  ): Promise<ResolutionCertificate> {
    const ruling = proposal.ruling!;
    const g = gathered ?? (await this.gather(tenantId, userId, ruling.issueKey));
    const previous = (await this.store.get(tenantId, proposal.id))?.history.at(-1)?.verdict ?? null;
    const certificate = await rehear({
      proposalId: proposal.id,
      ruling,
      evidence: g.evidence,
      unreadable: g.unreadable,
      notices: await this.store.notices(tenantId),
      noticePosted: proposal.state === 'EXECUTED',
      previous,
      writeReadBack: proposal.verification?.outcome ?? null,
      now: this.now(),
    });
    await this.store.append(tenantId, certificate);
    await this.store.index(tenantId, ruling.issueKey, proposal.id);
    await this.proposals.put({ ...proposal, resolution: summary(certificate) });
    await this.record(
      tenantId,
      userId,
      'resolution_rehearing',
      proposal.id,
      certificate.verdict === 'RESOLVED' ? 'success' : 'failure',
      [ruling.ruled.evidenceId, ...ruling.overruled.map((o) => o.evidenceId)],
      certificate.digest,
    );
    await new MemoryService(this.deps.kvs)
      .traceStep(tenantId, ruling.issueKey, {
        actor: 'contextcourt-engine',
        actorKind: 'engine',
        kind: 'rehear',
        summary:
          `Re-heard the question "${describe(ruling.question)}": ${certificate.verdict}${certificate.mode ? ` (${certificate.mode.replace(/_/g, ' ')})` : ''}. ${certificate.reasons[0] ?? ''}`.trim(),
        refs: [proposal.id, certificate.digest],
        passed: certificate.verdict === 'RESOLVED',
      })
      .catch(() => undefined);
    return certificate;
  }

  /** Every ruling on an issue with its latest certificate; due rulings are re-heard first when asked. */
  async forIssue(tenantId: string, userId: string, issueKey: string, rehearDue: boolean) {
    const out: Array<{
      proposal: RemediationProposal;
      ruling: NonNullable<RemediationProposal['ruling']>;
      record: ResolutionRecord | null;
    }> = [];
    for (const id of await this.store.rulingsOn(tenantId, issueKey)) {
      const proposal = await this.proposals.get(tenantId, id);
      if (!proposal?.ruling) continue;
      let record = await this.store.get(tenantId, id);
      if (rehearDue && record?.due && proposal.state === 'EXECUTED') {
        await this.hear(tenantId, userId, proposal, null);
        record = await this.store.get(tenantId, id);
      }
      out.push({
        proposal: (await this.proposals.get(tenantId, id)) ?? proposal,
        ruling: proposal.ruling,
        record,
      });
    }
    return out;
  }

  async get(tenantId: string, proposalId: string) {
    const proposal = await this.proposals.get(tenantId, proposalId);
    if (!proposal?.ruling) return null;
    return { proposal, record: await this.store.get(tenantId, proposalId) };
  }

  /** A source on the issue changed: its rulings need a new hearing. */
  async markDue(tenantId: string, issueKey: string): Promise<number> {
    return this.store.markDue(tenantId, issueKey, this.now());
  }

  private async record(
    tenantId: string,
    actor: string,
    action: string,
    target: string,
    result: 'success' | 'failure' | 'denied',
    linkedEvidenceIds: string[],
    extra = '',
  ): Promise<void> {
    await recordAuditEvent(
      this.audit,
      {
        tenantId,
        actor,
        action,
        target,
        result,
        linkedEvidenceIds,
        requestFingerprint: await sha256Hex(JSON.stringify({ action, actor, target, result, extra })),
      },
      this.now(),
    ).catch(() => undefined);
  }
}

function describe(q: Question): string {
  return `${q.subject} — ${q.predicate}`;
}

export function summary(c: ResolutionCertificate): NonNullable<RemediationProposal['resolution']> {
  return { verdict: c.verdict, mode: c.mode, heardAt: c.heardAt, digest: c.digest };
}
