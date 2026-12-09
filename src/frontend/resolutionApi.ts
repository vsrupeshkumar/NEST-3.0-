/**
 * Closed-loop resolution calls for the UI: the Forge resolvers when live, the
 * in-browser court (the real pipeline over an in-memory Jira + Confluence)
 * in sandbox. Same shapes either way.
 *
 * In sandbox two personas act: the analyst rules, the reviewer approves and
 * applies. Live, the signed-in user is whoever they are; the server enforces
 * that the person who ruled cannot approve their own ruling.
 */
import { invoke } from './bridge';
import type { Finding, RemediationProposal } from '../core/types';
import type { RulingOptions } from '../core/ruling';
import type { ResolutionCertificate } from '../core/rehearing';
import type { ResolutionRecord } from '../storage/resolutionStore';
import type { PrepareRulingInput } from '../resolution/service';
import type { ResolutionCourt } from '../resolution/court';

export const SANDBOX_RULER = 'sandbox-analyst';
export const SANDBOX_REVIEWER = 'sandbox-reviewer';

export interface HearResponse {
  status: string;
  caseId?: string | null;
  findings?: Finding[];
  error?: string;
}
export interface OptionsResponse {
  status: string;
  options?: RulingOptions;
  unreadable?: string[];
  error?: string;
}
export interface RulingEntry {
  proposal: RemediationProposal;
  record: ResolutionRecord | null;
}
export interface ActionResponse {
  status: string;
  error?: string;
  code?: string;
  outcome?: { state: string; code?: string; detail?: string; changes?: string[] };
  certificate?: ResolutionCertificate | null;
}

let court: ResolutionCourt | null = null;
let courtLoading: Promise<ResolutionCourt> | null = null;

/** The sandbox court, created on first use (code-split from the main bundle). */
export async function sandboxCourt(): Promise<ResolutionCourt> {
  if (court) return court;
  courtLoading ??= import('../resolution/court').then((m) => (court = m.demoCourt()));
  return courtLoading;
}

/** Start the sandbox docket over. */
export async function resetSandboxCourt(): Promise<void> {
  const m = await import('../resolution/court');
  court = m.demoCourt();
  courtLoading = Promise.resolve(court);
}

export async function hearIssue(sandbox: boolean, issueKey: string): Promise<HearResponse> {
  if (sandbox) {
    const c = await sandboxCourt();
    if (!c.site.issues.has(issueKey))
      return { status: 'NOT_FOUND', error: `${issueKey} is not on the sandbox site; try DOC-9` };
    const a = await c.analyze(SANDBOX_RULER, issueKey);
    return {
      status: a.result.status,
      caseId: a.caseId,
      findings: a.caseId ? await c.findings(a.caseId) : [],
    };
  }
  const r = await invoke<{ status: string; caseId?: string; findings?: Finding[]; error?: string }>(
    'analyzeIssue',
    { issueKey },
  );
  return { status: r.status, caseId: r.caseId ?? null, findings: r.findings ?? [], error: r.error };
}

export async function rulingOptionsApi(sandbox: boolean, findingId: string): Promise<OptionsResponse> {
  if (sandbox) {
    const c = await sandboxCourt();
    return (await c.svc.options(c.tenantId, SANDBOX_RULER, findingId)) as OptionsResponse;
  }
  return invoke<OptionsResponse>('getRulingOptions', { findingId });
}

export async function prepareRulingApi(sandbox: boolean, input: PrepareRulingInput): Promise<ActionResponse> {
  if (sandbox) {
    const c = await sandboxCourt();
    return (await c.svc.prepare(c.tenantId, SANDBOX_RULER, input)) as ActionResponse;
  }
  return invoke<ActionResponse>('prepareRuling', { ...input });
}

export async function listRulingsApi(sandbox: boolean, issueKey: string): Promise<RulingEntry[]> {
  if (sandbox) {
    const c = await sandboxCourt();
    return c.svc.forIssue(c.tenantId, SANDBOX_RULER, issueKey, true);
  }
  const r = await invoke<{ status: string; rulings?: RulingEntry[] }>('listRulings', { issueKey });
  return r.rulings ?? [];
}

export async function decideRulingApi(
  sandbox: boolean,
  proposalId: string,
  decision: 'approve' | 'reject',
  rationale: string | null,
): Promise<ActionResponse> {
  if (sandbox) {
    const c = await sandboxCourt();
    return c.decide(proposalId, SANDBOX_REVIEWER, decision, rationale ?? undefined);
  }
  return invoke<ActionResponse>('decideProposal', { proposalId, decision, rationale });
}

export async function applyRulingApi(sandbox: boolean, proposalId: string): Promise<ActionResponse> {
  if (sandbox) {
    const c = await sandboxCourt();
    return (await c.svc.execute(c.tenantId, SANDBOX_REVIEWER, proposalId)) as ActionResponse;
  }
  return invoke<ActionResponse>('executeProposal', { proposalId });
}

export async function rehearApi(sandbox: boolean, proposalId: string): Promise<ActionResponse> {
  if (sandbox) {
    const c = await sandboxCourt();
    return (await c.svc.rehear(c.tenantId, SANDBOX_RULER, proposalId)) as ActionResponse;
  }
  return invoke<ActionResponse>('rehearCase', { proposalId });
}

/** Sandbox-only world events: real changes to the in-memory site. */
export async function sandboxEvent(
  event: 'reassert' | 'editPage' | 'restrictPage' | 'unrestrictPage',
): Promise<string> {
  const c = await sandboxCourt();
  const { demoEvents, DEMO_ISSUE } = await import('../resolution/court');
  switch (event) {
    case 'reassert': {
      const n = await demoEvents.reassert(c);
      return `Alex commented on ${DEMO_ISSUE} re-stating the overruled claim. The Jira trigger marked ${n} applied ruling(s) due for re-hearing.`;
    }
    case 'editPage':
      demoEvents.editDecisionPage(c);
      return 'Someone edited the decision page. Any approval bound to the old text is now stale.';
    case 'restrictPage':
      demoEvents.restrictDecisionPage(c, '7001', true);
      return 'You lost access to the decision page. ContextCourt will not guess what it says.';
    case 'unrestrictPage':
      demoEvents.restrictDecisionPage(c, '7001', false);
      return 'Access to the decision page is back.';
  }
}

/** The current text of the sandbox issue (to show what a write changed). */
export async function sandboxIssueText(issueKey: string): Promise<string | null> {
  const c = await sandboxCourt();
  return c.site.issues.get(issueKey)?.description ?? null;
}
