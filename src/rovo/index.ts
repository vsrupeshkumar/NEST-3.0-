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

const wrap =
  <R>(fn: (args: { payload: unknown; context: unknown }) => Promise<R>) =>
  async (payload: unknown, context?: unknown): Promise<R> =>
    fn(normalizeRovoInvocation(payload, context));

export const getCaseHandler = wrap(getCase);
export const investigateIssueHandler = wrap(investigateIssue);
export const getEvidenceHandler = wrap(getEvidence);
export const getImpactHandler = wrap(getImpact);
export const prepareRemediationHandler = wrap(prepareRemediation);
export const getApprovalStatusHandler = wrap(getApprovalStatus);
export const searchMemoryHandler = wrap(searchMemoryAction);
export const getDecisionTraceHandler = wrap(getDecisionTrace);
export const designExperimentHandler = wrap(designExperimentAction);
export const getExperimentReadoutHandler = wrap(getExperimentReadoutAction);
export const getContinuityRadarHandler = wrap(getContinuityRadarAction);
export const simulateHandoverHandler = wrap(simulateHandoverAction);
export const getResolutionProofHandler = wrap(getResolutionProofAction);
export const checkPlanHandler = wrap(checkPlanAction);
