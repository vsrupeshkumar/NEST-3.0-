/**
 * Resolvers for Decision Experiments, Knowledge Continuity and Case Rooms.
 *
 * Same contract as the rest of the backend: zod-validated input, tenant and
 * user from the platform context only, user-scoped Jira reads, rate limits,
 * every state change in the audit ledger. Errors are returned as
 * `{ status, error }`, never thrown to the UI.
 */
import { kvs } from '@forge/kvs';
import type Resolver from '@forge/resolver';
import { fetch as forgeFetch } from '@forge/api';
import type { JiraFetcher } from '../integrations/jira';
import { FlagsmithAdapter, type HttpFetcher } from '../integrations/flags';
import { labsCore, type Kvs } from '../labs/core';

export { contractSchema, labsCore, observationsSchema } from '../labs/core';

type Ctx = { payload?: unknown; context?: { cloudId?: string; accountId?: string } };

/**
 * Flagsmith, only when the admin configured it with Forge environment
 * variables (`forge variables set --encrypt FLAGSMITH_API_KEY …`,
 * `forge variables set FLAGSMITH_PROJECT_ID …`). The key never reaches the UI.
 */
export function flagsmithFromEnv(
  env: Record<string, string | undefined> = process.env,
): FlagsmithAdapter | null {
  const key = env.FLAGSMITH_API_KEY;
  const project = Number(env.FLAGSMITH_PROJECT_ID);
  if (!key || !Number.isInteger(project) || project <= 0) return null;
  const fetcher: HttpFetcher = async (url, init) => {
    const res = await forgeFetch(url, { method: init.method, headers: init.headers, body: init.body });
    return { ok: res.ok, status: res.status, json: () => res.json() };
  };
  return new FlagsmithAdapter(fetcher, project, key);
}

/** Register every labs resolver on the app's single Resolver instance. */
export function registerLabsResolvers(resolver: Resolver, jiraFetcher: JiraFetcher): void {
  const core = () => labsCore(kvs as unknown as Kvs, jiraFetcher, undefined, flagsmithFromEnv());
  const withUser =
    (fn: (c: ReturnType<typeof core>, t: string, u: string, p: unknown) => Promise<unknown>) =>
    async (ctx: unknown) => {
      const c = ctx as Ctx;
      const t = c.context?.cloudId;
      const u = c.context?.accountId;
      if (!t || !u) return { status: 'UNAUTHENTICATED', error: 'tenant context missing' };
      return fn(core(), t, u, c.payload);
    };
  resolver.define(
    'listExperiments',
    withUser((c, t) => c.listExperiments(t)),
  );
  resolver.define(
    'designExperiment',
    withUser((c, t, u, p) => c.designExperiment(t, u, p)),
  );
  resolver.define(
    'decideExperimentLaunch',
    withUser((c, t, u, p) => c.decideLaunch(t, u, p)),
  );
  resolver.define(
    'recordExperimentObservations',
    withUser((c, t, u, p) => c.recordObservations(t, u, p)),
  );
  resolver.define(
    'getExperimentReadout',
    withUser((c, t, _u, p) => c.readout(t, p)),
  );
  resolver.define(
    'stopExperiment',
    withUser((c, t, u, p) => c.stop(t, u, p)),
  );
  resolver.define(
    'decideExperiment',
    withUser((c, t, u, p) => c.decide(t, u, p)),
  );
  resolver.define(
    'applyExperimentFlag',
    withUser((c, t, u, p) => c.applyFlag(t, u, p)),
  );
  resolver.define(
    'getContinuityRadar',
    withUser((c, t) => c.radar(t)),
  );
  resolver.define(
    'simulateHandover',
    withUser((c, t, u, p) => c.handover(t, u, p)),
  );
  resolver.define(
    'scanKnowledge',
    withUser((c, t, u, p) => c.scanKnowledge(t, u, p)),
  );
  resolver.define(
    'getRoom',
    withUser((c, t, _u, p) => c.getRoom(t, p)),
  );
  resolver.define(
    'postRoomMessage',
    withUser((c, t, u, p) => c.postRoom(t, u, p)),
  );
  resolver.define(
    'fileRoomMotion',
    withUser((c, t, u, p) => c.fileMotion(t, u, p)),
  );
  resolver.define(
    'labelFinding',
    withUser((c, t, u, p) => c.labelFinding(t, u, p)),
  );
  resolver.define(
    'getVerdictCertificate',
    withUser((c, t, _u, p) => c.certificate(t, p)),
  );
  resolver.define(
    'getFlagDebt',
    withUser((c, t) => c.flagDebt(t)),
  );
  resolver.define(
    'getProofs',
    withUser((c, t) => c.proofs(t)),
  );
  resolver.define(
    'getLabelStats',
    withUser((c, t, u) => c.labelStats(t, u)),
  );
  resolver.define(
    'ruleRoomMotion',
    withUser((c, t, u, p) => c.ruleMotion(t, u, p)),
  );
}
