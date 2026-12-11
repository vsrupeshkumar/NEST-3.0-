/**
 * Forge function handlers for Rovo agent actions and rovo:mcp tools.
 *
 * Forge calls an action function as `handler(payload, context)`
 * (developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/):
 *   - the action INPUTS are top-level keys of `payload` (LLM-extracted — never
 *     trusted for identity or tenancy);
 *   - `payload.context` is platform-supplied: `cloudId`, `moduleKey`, and the
 *     product context (`jira.issueKey`, …);
 *   - the invoking user's `accountId` is platform-supplied in the context.
 *
 * `normalizeRovoInvocation` maps that shape onto the `{ payload, context }`
 * contract of ./actions. Identity is read ONLY from platform-supplied fields.
 * All actions run with the invoking user's permissions; prepare-remediation
 * is proposal-only and never executes a change.
 */
import {
  designExperimentAction,
  getContinuityRadarAction,
  getExperimentReadoutAction,
  simulateHandoverAction,
  getResolutionProofAction,
  checkPlanAction,
  getCase,
  getApprovalStatus,
  getDecisionTrace,
  searchMemoryAction,
  getEvidence,
  getImpact,
  investigateIssue,
  prepareRemediation,
} from './actions';
import { screenRequest, toPublicError } from '../security/guard';

type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

/** cloudId from an installation ARI such as `ari:cloud:jira::site/<cloudId>`. */
function cloudIdFromAri(ari: unknown): string | undefined {
  const m = typeof ari === 'string' ? /::site\/([0-9a-f-]{36})/i.exec(ari) : null;
  return m?.[1];
}

export interface NormalizedInvocation {
  /** Action inputs (untrusted, schema-validated by each action). */
  payload: Obj;
  /** Platform identity in the shape ./actions expects. */
  context: { context: { cloudId?: string; accountId?: string; issueKey?: string } };
}

export function normalizeRovoInvocation(payload: unknown, context?: unknown): NormalizedInvocation {
  const p = asObj(payload);
  const platform = asObj(p.context);
  const ctx = asObj(context);
  const principal = asObj(ctx.principal);
  const jira = asObj(platform.jira);

  const cloudId =
    str(platform.cloudId) ?? str(ctx.cloudId) ?? cloudIdFromAri(ctx.installContext) ?? undefined;
  const accountId = str(principal.accountId) ?? str(ctx.accountId) ?? str(platform.accountId) ?? undefined;

  // Inputs are every top-level key except the platform `context` object.
  const { context: _platform, ...inputs } = p;
  void _platform;
  // When the agent is opened on a Jira issue and the model omitted the key,
  // fall back to the platform-supplied issue key (still schema-validated).
  if (inputs.issueKey === undefined && str(jira.issueKey)) inputs.issueKey = jira.issueKey;

  return {
    payload: inputs,
    context: { context: { cloudId, accountId, issueKey: str(jira.issueKey) } },
  };
}

/** What an agent gets back when the guard stops a call or a step fails unexpectedly. */
export interface GuardedFailure {
  status: 'INVALID_INPUT' | 'UNAUTHENTICATED' | 'ERROR';
  error: string;
  ref?: string;
}

/**
 * Every action runs behind the request guard: the raw platform payload is
 * shape-checked before it is normalized, platform ids must look like ids, and
 * a failure reaches the agent as a short message with a reference, never as
 * internals.
 */
const wrap =
  <R>(entry: string, fn: (args: { payload: unknown; context: unknown }) => Promise<R>) =>
  async (payload: unknown, context?: unknown): Promise<R | GuardedFailure> => {
    const shape = screenRequest(entry, { payload, context }, undefined);
    if (shape) return shape;
    const invocation = normalizeRovoInvocation(payload, context);
    const refusal = screenRequest(entry, undefined, invocation.context.context);
    if (refusal) return refusal;
    try {
      return await fn(invocation);
    } catch (err) {
      const e = toPublicError(err, entry, invocation.context.context);
      return { status: 'ERROR', error: e.message, ref: e.ref };
    }
  };

export const getCaseHandler = wrap('rovo.getCase', getCase);
export const investigateIssueHandler = wrap('rovo.investigateIssue', investigateIssue);
export const getEvidenceHandler = wrap('rovo.getEvidence', getEvidence);
export const getImpactHandler = wrap('rovo.getImpact', getImpact);
export const prepareRemediationHandler = wrap('rovo.prepareRemediation', prepareRemediation);
export const getApprovalStatusHandler = wrap('rovo.getApprovalStatus', getApprovalStatus);
export const searchMemoryHandler = wrap('rovo.searchMemoryAction', searchMemoryAction);
export const getDecisionTraceHandler = wrap('rovo.getDecisionTrace', getDecisionTrace);
export const designExperimentHandler = wrap('rovo.designExperimentAction', designExperimentAction);
export const getExperimentReadoutHandler = wrap(
  'rovo.getExperimentReadoutAction',
  getExperimentReadoutAction,
);
export const getContinuityRadarHandler = wrap('rovo.getContinuityRadarAction', getContinuityRadarAction);
export const simulateHandoverHandler = wrap('rovo.simulateHandoverAction', simulateHandoverAction);
export const getResolutionProofHandler = wrap('rovo.getResolutionProofAction', getResolutionProofAction);
export const checkPlanHandler = wrap('rovo.checkPlanAction', checkPlanAction);
