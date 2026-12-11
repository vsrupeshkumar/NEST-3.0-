/**
 * Transport-independent Decision Labs core: zod-validated inputs, rate
 * limits and LabsService calls. No Forge imports, so the Custom UI sandbox
 * runs this exact code in the browser over an in-memory store, and the
 * Forge resolvers (src/resolvers/labs.ts) wrap it with platform identity.
 */
import { z } from 'zod';
import { LabsError, LabsService } from './service';
import { consumeRateLimitToken, type RateLimitStore } from '../core/rateLimit';
import { JiraAdapter, type JiraFetcher } from '../integrations/jira';
import { buildIssueEvidence } from '../integrations/evidence';
import type { KvsLike } from '../storage/caseStore';
import type { AuditSinkLike } from '../storage/auditStore';
import type { ExperimentContract, Observations } from '../core/experiments';
import type { FlagsmithAdapter } from '../integrations/flags';
import { publicMessage } from '../security/guard';

export type Kvs = KvsLike & AuditSinkLike;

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
  return { status: 'FAILED', error: publicMessage(err, 'unexpected error', 'labs') };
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
    async labelFinding(t: string, u: string, payload: unknown) {
      const p = z
        .object({
          findingId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
          label: z.enum(['correct', 'false_alarm']),
        })
        .safeParse(payload);
      if (!p.success)
        return { status: 'INVALID_INPUT', error: 'findingId and label (correct | false_alarm) required' };
      const rl = await limited(store, t, u, 'labs');
      if (rl) return rl;
      try {
        const label = await svc.labelFinding(t, u, p.data.findingId, p.data.label);
        return { status: 'OK', label, stats: await svc.labelStats(t, u) };
      } catch (e) {
        return fail(e);
      }
    },
    async certificate(t: string, payload: unknown) {
      const p = z.object({ findingId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/) }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'findingId required' };
      const c = await svc.certificate(t, p.data.findingId);
      return c
        ? { status: 'OK', ...c }
        : { status: 'NOT_FOUND', error: 'no certificate: only verified contradictions are certified' };
    },
    async flagDebt(t: string) {
      return { status: 'OK', debt: await svc.flagDebt(t) };
    },
    async proofs(t: string) {
      const [repair, survival, certs] = await Promise.all([
        svc.repairPlan(t),
        svc.survival(t),
        svc.certificates(t),
      ]);
      return {
        status: 'OK',
        repair,
        survival,
        certificates: certs.map((c) => ({
          findingId: c.findingId,
          detectionType: c.detectionType,
          rule: c.rule,
          statements: c.sides.map((s) => s.statement),
          issuedAt: c.issuedAt,
        })),
      };
    },
    async labelStats(t: string, u: string) {
      return { status: 'OK', stats: await svc.labelStats(t, u) };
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
