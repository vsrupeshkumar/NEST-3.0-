/**
 * Resolvers for Decision Experiments, Knowledge Continuity and Case Rooms.
 *
 * Same contract as the rest of the backend: zod-validated input, tenant and
 * user from the platform context only, user-scoped Jira reads, rate limits,
 * every state change in the audit ledger. Errors are returned as
 * `{ status, error }`, never thrown to the UI.
 */
import { z } from 'zod';
import { kvs } from '@forge/kvs';
import type Resolver from '@forge/resolver';
import { LabsError, LabsService } from '../labs/service';
import { consumeRateLimitToken, type RateLimitStore } from '../core/rateLimit';
import { JiraAdapter, type JiraFetcher } from '../integrations/jira';
import { buildIssueEvidence } from '../integrations/evidence';
import type { KvsLike } from '../storage/caseStore';
import type { AuditSinkLike } from '../storage/auditStore';
import type { ExperimentContract, Observations } from '../core/experiments';
import { FlagsmithAdapter, type HttpFetcher } from '../integrations/flags';
import { fetch as forgeFetch } from '@forge/api';

type Kvs = KvsLike & AuditSinkLike;

const flagKey = z.string().regex(/^[a-z0-9][a-z0-9_-]{1,63}$/);
const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const issueKey = z.string().regex(/^[A-Z][A-Z0-9]*-\d+$/);
const experimentId = z.string().regex(/^exp_[a-z0-9]+_[a-z0-9]+$/);

export const contractSchema = z.object({
  flagKey,
  subject: text(3, 80),
  hypothesis: text(10, 400),
  primaryMetric: text(2, 80),
  variants: z
    .array(
      z.object({
        key: z.string().regex(/^[A-Za-z0-9_-]{1,24}$/),
        description: text(1, 120),
        allocation: z.number().gt(0).lt(1),
      }),
    )
    .length(2),
  guardrails: z.array(z.object({ name: text(2, 60), harm: z.enum(['increase', 'decrease']) })).max(5),
  alpha: z.number().gt(0).max(0.2),
  power: z.number().min(0.5).lt(1),
  baselineRate: z.number().gt(0).lt(1),
  relativeMde: z.number().gt(0).max(5),
});

const arm = z
  .object({ n: z.number().int().min(0).max(1e9), conversions: z.number().int().min(0) })
  .refine((a) => a.conversions <= a.n, 'conversions cannot exceed exposures');
const metricObs = z.object({ arms: z.record(z.string().regex(/^[A-Za-z0-9_-]{1,24}$/), arm) });
export const observationsSchema = z.object({
  primary: metricObs,
  guardrails: z.record(text(2, 60), metricObs).default({}),
});

const topicSchema = z.string().regex(/^(?:case-[a-z0-9-]+|[A-Z][A-Z0-9]*-\d+|exp_[a-z0-9]+_[a-z0-9]+)$/);
const motionSchema = z.object({
  kind: z.enum(['remediation', 'launch_experiment', 'record_decision', 'handover']),
  target: text(1, 120),
  summary: text(3, 300),
  citations: z.array(z.string().min(1).max(160)).min(1).max(20),
});

function fail(err: unknown) {
  if (err instanceof LabsError) return { status: err.code, error: err.message };
  return { status: 'FAILED', error: err instanceof Error ? err.message : 'unexpected error' };
}

async function limited(store: Kvs, tenantId: string, userId: string, action: 'labs' | 'scan') {
  const rl = await consumeRateLimitToken({
    store: store as unknown as RateLimitStore,
    tenantId,
    userId,
    action,
    clock: { now: () => Date.now() },
  });
  return rl.allowed
    ? null
    : { status: 'RATE_LIMITED', error: `rate limit exceeded — retry in ${rl.retryAfterSeconds}s` };
}

/** Transport-independent core, exported for integration tests. */
export function labsCore(
  store: Kvs,
  jiraFetcher?: JiraFetcher,
  now?: () => Date,
  flagsmith?: FlagsmithAdapter | null,
) {
  const svc = new LabsService({ kvs: store, now, flagsmith });
  return {
    svc,
    async listExperiments(t: string) {
      const list = await svc.list(t);
      return { status: 'OK', experiments: list };
    },
    async designExperiment(t: string, u: string, payload: unknown) {
      const p = z
        .object({ contract: contractSchema, linkedIssueKey: issueKey.nullable().default(null) })
        .safeParse(payload);
      if (!p.success)
        return {
          status: 'INVALID_INPUT',
          error: p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        };
      const rl = await limited(store, t, u, 'labs');
      if (rl) return rl;
      try {
        return {
          status: 'OK',
          experiment: await svc.design(t, u, p.data.contract as ExperimentContract, p.data.linkedIssueKey),
        };
      } catch (e) {
        return fail(e);
      }
    },
    async decideLaunch(t: string, u: string, payload: unknown) {
      const p = z.object({ experimentId, decision: z.enum(['approve', 'reject']) }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'experimentId and decision required' };
      const rl = await limited(store, t, u, 'labs');
      if (rl) return rl;
      try {
        return {
          status: 'OK',
          ...(await svc.decideLaunch(t, u, p.data.experimentId, p.data.decision === 'approve')),
        };
      } catch (e) {
        return fail(e);
      }
    },
    async recordObservations(t: string, u: string, payload: unknown) {
      const p = z.object({ experimentId, observations: observationsSchema }).safeParse(payload);
      if (!p.success)
        return { status: 'INVALID_INPUT', error: p.error.issues.map((i) => i.message).join('; ') };
      const rl = await limited(store, t, u, 'labs');
      if (rl) return rl;
      try {
        return {
          status: 'OK',
          stored: await svc.recordObservations(
            t,
            u,
            p.data.experimentId,
            p.data.observations as Observations,
            'manual_entry',
          ),
        };
      } catch (e) {
        return fail(e);
      }
    },
    async readout(t: string, payload: unknown) {
      const p = z.object({ experimentId }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'experimentId required' };
      try {
        return { status: 'OK', ...(await svc.readout(t, p.data.experimentId)) };
      } catch (e) {
        return fail(e);
      }
    },
    async stop(t: string, u: string, payload: unknown) {
      const p = z.object({ experimentId }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'experimentId required' };
      try {
        return { status: 'OK', experiment: await svc.stop(t, u, p.data.experimentId) };
      } catch (e) {
        return fail(e);
      }
    },
    async applyFlag(t: string, u: string, payload: unknown) {
      const p = z.object({ experimentId }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'experimentId required' };
      try {
        return { status: 'OK', experiment: await svc.applyFlagPlan(t, u, p.data.experimentId) };
      } catch (e) {
        return fail(e);
      }
    },
    async decide(t: string, u: string, payload: unknown) {
      const p = z.object({ experimentId }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'experimentId required' };
      try {
        return { status: 'OK', experiment: await svc.decide(t, u, p.data.experimentId) };
      } catch (e) {
        return fail(e);
      }
    },
    async radar(t: string) {
      return { status: 'OK', radar: await svc.radar(t) };
    },
    async handover(t: string, u: string, payload: unknown) {
      const p = z.object({ person: text(1, 120) }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'person required' };
      return { status: 'OK', plan: await svc.handover(t, u, p.data.person) };
    },
    /** Read up to 50 recently updated issues of a project as the user and record who stated what. */
    async scanKnowledge(t: string, u: string, payload: unknown) {
      const p = z.object({ projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,9}$/) }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'a Jira project key is required' };
      if (!jiraFetcher) return { status: 'FAILED', error: 'Jira is not available' };
      const rl = await limited(store, t, u, 'scan');
      if (rl) return rl;
      try {
        const issues = await new JiraAdapter(jiraFetcher).searchAllIssues(
          `project = "${p.data.projectKey}" ORDER BY updated DESC`,
          2,
        );
        let events = 0;
        for (const issue of issues) {
          const evidence = (await buildIssueEvidence(t, u, issue)).map((b) => b.evidence);
          events += await svc.captureKnowledge(t, issue.key, LabsService.authoredRecords(evidence, [issue]));
        }
        return { status: 'OK', issuesRead: issues.length, events, radar: await svc.radar(t) };
      } catch (e) {
        return fail(e);
      }
    },
    async getRoom(t: string, payload: unknown) {
      const p = z.object({ topic: topicSchema }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'valid topic required' };
      const room = await svc.room(t, p.data.topic);
      return { status: 'OK', room, integrity: await svc.verifyRoom(t, p.data.topic) };
    },
    async postRoom(t: string, u: string, payload: unknown) {
      const p = z.object({ topic: topicSchema, text: text(1, 1000) }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'topic and text (1–1000 chars) required' };
      const rl = await limited(store, t, u, 'labs');
      if (rl) return rl;
      try {
        return { status: 'OK', room: await svc.postMessage(t, u, p.data.topic, p.data.text) };
      } catch (e) {
        return fail(e);
      }
    },
    async fileMotion(t: string, u: string, payload: unknown) {
      const p = z.object({ topic: topicSchema, motion: motionSchema }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'topic and a cited motion required' };
      try {
        return { status: 'OK', room: await svc.fileMotion(t, u, p.data.topic, p.data.motion) };
      } catch (e) {
        return fail(e);
      }
    },
    async ruleMotion(t: string, u: string, payload: unknown) {
      const p = z
        .object({
          topic: topicSchema,
          motionId: z.string().regex(/^motion_[a-z0-9-]+_\d+$/),
          grant: z.boolean(),
          reason: z.string().max(300).optional(),
        })
        .safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'topic, motionId and grant required' };
      try {
        return {
          status: 'OK',
          room: await svc.ruleOnMotion(t, u, p.data.topic, p.data.motionId, p.data.grant, p.data.reason),
        };
      } catch (e) {
        return fail(e);
      }
    },
  };
}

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
    'ruleRoomMotion',
    withUser((c, t, u, p) => c.ruleMotion(t, u, p)),
  );
}
