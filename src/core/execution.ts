/**
 * Human decision + execution of remediation proposals (Layer F, second half).
 *
 * The approval state machine in core/approval.ts defines the transitions and
 * authorization checks; this module implements the reachable paths the
 * Review queue drives:
 *
 *   PENDING_APPROVAL --approve-->  APPROVED  (binding created, self-approval rejected)
 *   PENDING_APPROVAL --reject--->  REJECTED
 *   APPROVED        --execute-->  EXECUTED / EXECUTION_FAILED
 *
 * Execution performs a real Jira write through an injected fetcher and is
 * guarded by assertExecutionAuthorized (tenant, target, operation, payload
 * digest, expiry, replay). An agent can prepare a proposal but can never
 * approve or execute it — both require an authenticated human who is not the
 * proposal actor.
 */
import { assertExecutionAuthorized, bindApproval, SelfApprovalError, transition } from './approval';
import type { RemediationProposal } from './types';
import { replaceTextInAdf, textToAdfDoc } from '../integrations/adf';
import { renderNotice, type Ruling } from './ruling';
import { proposalTraceMarker } from './verification';

/** Structurally identical to the Jira adapter's fetcher; kept local to avoid layer coupling. */
export type WriteFetcher = (
  path: string,
  init?: { method?: string; body?: unknown },
) => Promise<{ ok: boolean; status: number; json: unknown }>;

export class DecisionError extends Error {
  override readonly name = 'DecisionError';
  constructor(
    message: string,
    public readonly code:
      | 'INVALID_STATE'
      | 'SELF_APPROVAL'
      | 'NOT_APPROVER'
      | 'NOT_ACTOR'
      | 'UNAUTHORIZED'
      | 'UNSUPPORTED_TARGET'
      | 'EVIDENCE_CHANGED'
      | 'UNSAFE_CORRECTION',
  ) {
    super(message);
    this.name = 'DecisionError';
  }
}

/** Apply a human decision to a pending proposal. */
export function decideProposal(args: {
  proposal: RemediationProposal;
  decision: 'approve' | 'reject';
  approverUserId: string;
  now: Date;
  /** Approval validity window in ms; defaults to 1 hour. */
  validityMs?: number;
  /** Reviewer rationale; stored with rejections (ignored on approval). */
  rationale?: string | null;
}): RemediationProposal {
  if (args.proposal.state !== 'PENDING_APPROVAL') {
    throw new DecisionError(
      `proposal is ${args.proposal.state}, only PENDING_APPROVAL proposals can be decided`,
      'INVALID_STATE',
    );
  }
  if (args.decision === 'reject') {
    const rationale = args.rationale?.trim() || null;
    return {
      ...args.proposal,
      state: transition(args.proposal.state, 'REJECTED'),
      binding: null,
      decisionRationale: rationale,
    };
  }
  // bindApproval rejects self-approval (approver === proposal actor).
  let binding;
  try {
    binding = bindApproval({
      approverUserId: args.approverUserId,
      tenantId: args.proposal.tenantId,
      target: args.proposal.target,
      operation: args.proposal.operation,
      payloadDigest: args.proposal.payloadDigest,
      now: args.now,
      proposalActor: args.proposal.actor,
      validityMs: args.validityMs,
      evidenceFingerprint: args.proposal.evidenceFingerprint ?? null,
    });
  } catch (err) {
    if (err instanceof SelfApprovalError) {
      throw new DecisionError(err.message, 'SELF_APPROVAL');
    }
    throw err;
  }
  return { ...args.proposal, state: transition(args.proposal.state, 'APPROVED'), binding };
}

export interface ExecutionOutcome {
  state: 'EXECUTED' | 'EXECUTION_FAILED';
  /** What actually happened — recorded in the audit ledger. */
  detail: string;
  /** Jira resource created/updated, when the operation succeeded. */
  resultRef: string | null;
  /** Why execution was refused, when it was (e.g. EVIDENCE_CHANGED). */
  code?: DecisionError['code'];
  /** EVIDENCE_CHANGED: what changed in the sources since the approval. */
  changes?: string[];
}

/**
 * Execute an approved proposal against Jira. Every authorization invariant is
 * re-checked here (defense in depth) before the write is attempted.
 */
export async function executeProposal(args: {
  proposal: RemediationProposal;
  /** Authenticated user requesting execution — must be the approver on record. */
  executorUserId: string;
  executedDigests: string[];
  now: Date;
  fetcher: WriteFetcher;
  /**
   * Ruling proposals: the fingerprint of a FRESH read of the cited sources,
   * taken just before this call, and what differs from the approved one.
   * A proposal bound to evidence is never executed without it.
   */
  evidenceCheck?: { fingerprint: string; changes: string[] } | null;
}): Promise<ExecutionOutcome> {
  const { proposal } = args;
  try {
    assertExecutionAuthorized({
      state: proposal.state,
      binding: proposal.binding,
      payloadDigest: proposal.payloadDigest,
      tenantId: proposal.tenantId,
      target: proposal.target,
      operation: proposal.operation,
      executedDigests: args.executedDigests,
      now: args.now,
      evidenceFingerprint: proposal.evidenceFingerprint ?? null,
    });
    if (proposal.binding!.approverUserId !== args.executorUserId) {
      throw new DecisionError('only the approver on record may execute this proposal', 'NOT_APPROVER');
    }
    if (proposal.evidenceFingerprint) {
      if (!args.evidenceCheck) {
        throw new DecisionError(
          'a fresh read of the sources is required before this write',
          'EVIDENCE_CHANGED',
        );
      }
      if (args.evidenceCheck.fingerprint !== proposal.evidenceFingerprint) {
        const changes = args.evidenceCheck.changes.length
          ? args.evidenceCheck.changes
          : ['the cited sources changed'];
        return {
          state: 'EXECUTION_FAILED',
          detail: `stale approval: the evidence changed after it was approved — ${changes.join('; ')}. Nothing was written; draft a new ruling.`,
          resultRef: null,
          code: 'EVIDENCE_CHANGED',
          changes,
        };
      }
    }
    const result = await performOperation(proposal, args.executorUserId, args.fetcher);
    return result;
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'execution failed';
    return {
      state: 'EXECUTION_FAILED',
      detail,
      resultRef: null,
      ...(err instanceof DecisionError ? { code: err.code } : {}),
    };
  }
}

/** Map a remediation operation to its concrete Jira write. */
async function performOperation(
  proposal: RemediationProposal,
  approverId: string,
  fetcher: WriteFetcher,
): Promise<ExecutionOutcome> {
  if (proposal.targetSystem !== 'jira') {
    throw new DecisionError(`unsupported target system: ${proposal.targetSystem}`, 'UNSUPPORTED_TARGET');
  }
  if (proposal.target === 'unspecified') {
    throw new DecisionError(
      'proposal has no concrete Jira target; it cannot be executed',
      'UNSUPPORTED_TARGET',
    );
  }

  if (proposal.operation === 'create_remediation_issue') {
    return createRemediationIssue(proposal, approverId, fetcher);
  }
  if (proposal.operation === 'record_ruling' || proposal.operation === 'correct_requirement') {
    return applyRuling(proposal, approverId, fetcher);
  }
  return postApprovalComment(proposal, approverId, fetcher);
}

/**
 * create_remediation_issue → POST /rest/api/3/issue.
 * The project is derived from the target issue key prefix (PAY-142 → PAY) and
 * the standard "Task" issue type is used. When a site lacks that type the
 * execution fails explicitly (EXECUTION_FAILED) — never silently.
 */
async function createRemediationIssue(
  proposal: RemediationProposal,
  approverId: string,
  fetcher: WriteFetcher,
): Promise<ExecutionOutcome> {
  const projectKey = proposal.target.split('-')[0]!.toUpperCase();
  if (!/^[A-Z][A-Z0-9]*$/.test(projectKey)) {
    throw new DecisionError(
      `cannot derive a Jira project key from target ${proposal.target}`,
      'UNSUPPORTED_TARGET',
    );
  }
  const summary = `ContextCourt remediation: ${proposal.expectedChange}`.slice(0, 250);
  const description = [
    `This remediation issue was created by ContextCourt AI after a human approval.`,
    ``,
    `Case: ${proposal.caseId}`,
    `Target: ${proposal.target}`,
    `Operation: ${proposal.operation}`,
    `Approved by: ${approverId}`,
    `Supported by findings: ${proposal.supportingFindingIds.join(', ')}`,
    proposalTraceMarker(proposal.id),
  ].join('\n');
  const issueType = await pickIssueType(fetcher, projectKey);
  const res = await fetcher('/rest/api/3/issue', {
    method: 'POST',
    body: {
      fields: {
        project: { key: projectKey },
        issuetype: issueType,
        summary,
        description: textToAdfDoc(description),
      },
    },
  });
  if (!res.ok) {
    throw new Error(`jira issue creation failed with status ${res.status}`);
  }
  const key = (res.json as { key?: string } | null)?.key ?? null;
  return {
    state: 'EXECUTED',
    detail: `created remediation issue ${key ?? '(key not returned)'} in project ${projectKey}`,
    resultRef: key,
  };
}

/** All other operations → approval-traced comment on the target issue. */
async function postApprovalComment(
  proposal: RemediationProposal,
  approverId: string,
  fetcher: WriteFetcher,
): Promise<ExecutionOutcome> {
  const body = [
    `ContextCourt remediation executed after human approval.`,
    ``,
    `Operation: ${proposal.operation}`,
    `Case: ${proposal.caseId}`,
    `Proposal: ${proposal.id}`,
    `Approved by: ${approverId}`,
    `Change: ${proposal.expectedChange}`,
    `Supported by findings: ${proposal.supportingFindingIds.join(', ')}`,
    proposalTraceMarker(proposal.id),
  ].join('\n');
  const res = await fetcher(`/rest/api/3/issue/${encodeURIComponent(proposal.target)}/comment`, {
    method: 'POST',
    body: textToAdfDoc(body),
  });
  if (!res.ok) {
    throw new Error(`jira comment failed with status ${res.status} on ${proposal.target}`);
  }
  return {
    state: 'EXECUTED',
    detail: `posted approval-traced comment on ${proposal.target}`,
    resultRef: proposal.target,
  };
}

/**
 * Ruling operations (0.10.0). `correct_requirement` first replaces the
 * overruled sentence in the issue description (refused, with nothing written,
 * when that cannot be done safely), then both operations post the ruling
 * notice. Neither claims the conflict is resolved: that is for the re-hearing.
 */
async function applyRuling(
  proposal: RemediationProposal,
  approverId: string,
  fetcher: WriteFetcher,
): Promise<ExecutionOutcome> {
  const payload = proposal.payload as {
    ruling?: Ruling;
    correction?: { find: string; replace: string } | null;
  };
  const ruling = payload?.ruling;
  if (!ruling) throw new DecisionError('ruling proposal carries no ruling', 'UNSUPPORTED_TARGET');
  const issue = encodeURIComponent(proposal.target);
  let corrected = false;
  if (proposal.operation === 'correct_requirement') {
    const correction = payload.correction;
    if (!correction)
      throw new DecisionError('correction missing from the approved payload', 'UNSAFE_CORRECTION');
    const current = await fetcher(`/rest/api/3/issue/${issue}?fields=description`);
    if (!current.ok)
      throw new Error(`could not read the description of ${proposal.target} (status ${current.status})`);
    const description = (current.json as { fields?: { description?: unknown } })?.fields?.description;
    const replaced = replaceTextInAdf(description, correction.find, correction.replace);
    if (!replaced.ok)
      throw new DecisionError(`requirement not corrected: ${replaced.reason}`, 'UNSAFE_CORRECTION');
    const put = await fetcher(`/rest/api/3/issue/${issue}`, {
      method: 'PUT',
      body: { fields: { description: replaced.doc } },
    });
    if (!put.ok)
      throw new Error(`jira description update failed with status ${put.status} on ${proposal.target}`);
    corrected = true;
  }
  const res = await fetcher(`/rest/api/3/issue/${issue}/comment`, {
    method: 'POST',
    body: textToAdfDoc(renderNotice(ruling, approverId, proposal.id)),
  });
  if (!res.ok) {
    if (!corrected) throw new Error(`jira comment failed with status ${res.status} on ${proposal.target}`);
    return {
      state: 'EXECUTED',
      detail: `corrected the requirement on ${proposal.target}; the ruling notice failed (status ${res.status})`,
      resultRef: proposal.target,
    };
  }
  return {
    state: 'EXECUTED',
    detail: corrected
      ? `corrected the requirement on ${proposal.target} and posted the ruling notice`
      : `posted the ruling notice on ${proposal.target}`,
    resultRef: proposal.target,
  };
}

// ---------------------------------------------------------------------------
// Cancellation / revocation (2026-10-31 dynamics pass)
// ---------------------------------------------------------------------------

/**
 * Cancel a proposal before execution, with authority rules:
 *  - PENDING_APPROVAL → the proposal ACTOR may withdraw their own proposal;
 *  - APPROVED         → only the approver on record may revoke before execution.
 * Anything later (EXECUTED / terminal) is irreversible by design — replay and
 * audit integrity outrank convenience. The rationale, when given, is stored
 * on the proposal and audited by the caller.
 */
export function cancelProposal(args: {
  proposal: RemediationProposal;
  requesterUserId: string;
  now: Date;
  rationale?: string | null;
}): RemediationProposal {
  const { proposal } = args;
  if (proposal.state === 'PENDING_APPROVAL') {
    if (proposal.actor !== args.requesterUserId) {
      throw new DecisionError('only the proposal author may withdraw a pending proposal', 'NOT_ACTOR');
    }
    return {
      ...proposal,
      state: transition(proposal.state, 'CANCELLED'),
      binding: null,
      decisionRationale: args.rationale?.trim() || (proposal.decisionRationale ?? null),
    };
  }
  if (proposal.state === 'APPROVED') {
    if (!proposal.binding || proposal.binding.approverUserId !== args.requesterUserId) {
      throw new DecisionError('only the approver on record may revoke an approved proposal', 'NOT_APPROVER');
    }
    return {
      ...proposal,
      state: transition(proposal.state, 'CANCELLED'),
      binding: null,
      decisionRationale: args.rationale?.trim() || (proposal.decisionRationale ?? null),
    };
  }
  throw new DecisionError(
    `proposal is ${proposal.state}; only PENDING_APPROVAL or APPROVED proposals can be cancelled`,
    'INVALID_STATE',
  );
}

/**
 * Issue type for a remediation issue. Projects do not all have "Task"
 * (team-managed or customised schemes): ask the project which standard types
 * it offers and prefer Task, then Story, then the first non-subtask type.
 * If the lookup fails, fall back to "Task" and let Jira report the error.
 */
export async function pickIssueType(
  fetcher: (
    path: string,
    init?: { method?: string; body?: unknown },
  ) => Promise<{ ok: boolean; status: number; json: unknown }>,
  projectKey: string,
): Promise<{ id: string } | { name: string }> {
  try {
    const res = await fetcher(`/rest/api/3/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes`);
    if (!res.ok) return { name: 'Task' };
    const body = res.json as { issueTypes?: unknown; values?: unknown };
    const list = (
      Array.isArray(body?.issueTypes) ? body.issueTypes : Array.isArray(body?.values) ? body.values : []
    ) as Array<{
      id?: unknown;
      name?: unknown;
      subtask?: unknown;
    }>;
    const types = list.filter(
      (t) => typeof t.id === 'string' && typeof t.name === 'string' && t.subtask !== true,
    ) as Array<{
      id: string;
      name: string;
    }>;
    const pick =
      types.find((t) => t.name.toLowerCase() === 'task') ??
      types.find((t) => t.name.toLowerCase() === 'story') ??
      types[0];
    return pick ? { id: pick.id } : { name: 'Task' };
  } catch {
    return { name: 'Task' };
  }
}
