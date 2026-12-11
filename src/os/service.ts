/**
 * Resolver-shaped surface of the operating loop, shared by Forge and the
 * browser sandbox. Every payload is validated; tenant and user come from the
 * platform context; errors come back as `{ status, error }`.
 *
 * Governance controls (kill switch, capability rollout, forgetting a source)
 * need an administrator. In Forge that is Jira's ADMINISTER permission for
 * the caller, checked on every call.
 */
import { z } from 'zod';
import type { AuditSink } from '../audit/auditLog';
import { recordAuditEvent } from '../audit/auditLog';
import { sha256Hex } from '../core/digest';
import { OperatingLoop, LoopError, type Run } from './engine';
import { parseIntent } from './planner';
import { eraseDerived } from './erasure';
import { composeView } from './views';
import { loopMetrics, toOtlpJson } from './telemetry';
import { EVAL_CASES, fictionalCorpus } from './corpus';
import { evaluateRollout } from './evaluation';
import { memoryDeps } from './memoryDeps';
import { AGENTS, BASE_POLICY, type Capability } from './governance';
import { SKILLS, type OsDeps } from './skills';
import type { Fact } from './kg';
import type { OsKvs } from './store';
import { scan } from './store';
import { publicMessage } from '../security/guard';

export interface OsServiceOptions {
  kvs: OsKvs;
  audit: AuditSink;
  deps: OsDeps;
  isAdmin: (tenantId: string, user: string) => Promise<boolean>;
  now?: () => Date;
  /** Fresh isolated store for the evaluation suite (never the tenant's data). */
  evalStore: () => { kvs: OsKvs; audit: AuditSink };
}

type Out = Record<string, unknown> & { status: string; error?: string };

const KNOWN_CAPABILITIES = new Set(
  SKILLS.flatMap((s) => [s.capability, s.variantCapability]).filter((c): c is string => !!c),
);

const runId = z.string().regex(/^run_[a-z0-9]{2,30}$/);
const isoDate = z.string().datetime();

function fail(e: unknown): Out {
  if (e instanceof LoopError) return { status: e.code, error: e.message };
  return { status: 'FAILED', error: publicMessage(e, 'operating loop error', 'os') };
}

function summary(r: Run) {
  return {
    id: r.id,
    intent: r.intent,
    state: r.state,
    requestedBy: r.requestedBy,
    assignee: r.assignee,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    outcome: r.outcome,
    waiting: Object.values(r.steps)
      .filter((s) => s.status === 'awaiting_approval')
      .map((s) => s.id),
  };
}

export function osService(o: OsServiceOptions) {
  const loop = new OperatingLoop({ kvs: o.kvs, audit: o.audit, deps: o.deps, now: o.now });
  const now = o.now ?? (() => new Date());

  const admin = async (t: string, u: string): Promise<Out | null> =>
    (await o.isAdmin(t, u)) ? null : { status: 'FORBIDDEN', error: 'administrator permission required' };

  /** Facts are only returned when the asker can still read their source. */
  const readable = async (t: string, u: string, facts: Fact[]) => {
    const ok = await o.deps.canRead(t, u, [...new Set(facts.map((f) => f.provenance.sourceObjectId))]);
    const kept = facts.filter((f) => ok.has(f.provenance.sourceObjectId));
    return { facts: kept, withheld: facts.length - kept.length };
  };

  const full = async (t: string, r: Run) => ({
    status: 'OK',
    run: r,
    view: composeView(r),
    // The latest 300 inline; `eventsTotal` says when there are more (page them with `events`).
    ...(await (async () => {
      const all = await loop.events(t, r.id);
      return { events: all.slice(-300), eventsTotal: all.length, eventsTruncated: all.length > 300 };
    })()),
    chain: await loop.verifyEvents(t, r.id),
  });

  return {
    loop,

    async parse(_t: string, _u: string, payload: unknown): Promise<Out> {
      const p = z.object({ text: z.string().min(1).max(300) }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'text required' };
      return { status: 'OK', ...parseIntent(p.data.text) };
    },

    async start(t: string, u: string, payload: unknown): Promise<Out> {
      const p = z
        .object({ text: z.string().max(300).optional(), intent: z.unknown().optional() })
        .safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'text or intent required' };
      let intent = p.data.intent;
      if (!intent) {
        const parsed = parseIntent(p.data.text ?? '');
        if (!parsed.intent)
          return { status: 'INVALID_INPUT', error: parsed.interpretation, suggestions: parsed.suggestions };
        intent = parsed.intent;
      }
      try {
        const r = await loop.start(t, u, intent);
        return full(t, await loop.advance(t, u, r.id));
      } catch (e) {
        return fail(e);
      }
    },

    async advance(t: string, u: string, payload: unknown): Promise<Out> {
      const p = z.object({ runId }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'runId required' };
      try {
        return full(t, await loop.advance(t, u, p.data.runId));
      } catch (e) {
        return fail(e);
      }
    },

    async approve(t: string, u: string, payload: unknown): Promise<Out> {
      const p = z
        .object({
          runId,
          stepId: z.string().regex(/^[a-z]{2,20}$/),
          approve: z.boolean(),
          note: z.string().max(300).optional(),
        })
        .safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'runId, stepId and approve required' };
      try {
        await loop.approve(t, u, p.data.runId, p.data.stepId, p.data.approve, p.data.note ?? '');
        return full(t, await loop.advance(t, u, p.data.runId));
      } catch (e) {
        return fail(e);
      }
    },

    async cancel(t: string, u: string, payload: unknown): Promise<Out> {
      const p = z.object({ runId, reason: z.string().min(1).max(200) }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'runId and reason required' };
      try {
        return full(t, await loop.cancel(t, u, p.data.runId, p.data.reason));
      } catch (e) {
        return fail(e);
      }
    },

    async comment(t: string, u: string, payload: unknown): Promise<Out> {
      const p = z.object({ runId, text: z.string().min(1).max(1000) }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'runId and text required' };
      try {
        return full(t, await loop.comment(t, u, p.data.runId, p.data.text));
      } catch (e) {
        return fail(e);
      }
    },

    async assign(t: string, u: string, payload: unknown): Promise<Out> {
      const p = z.object({ runId, assignee: z.string().min(1).max(80).nullable() }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'runId and assignee required' };
      try {
        return full(t, await loop.assign(t, u, p.data.runId, p.data.assignee));
      } catch (e) {
        return fail(e);
      }
    },

    async get(t: string, _u: string, payload: unknown): Promise<Out> {
      const p = z.object({ runId }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'runId required' };
      try {
        return full(t, await loop.get(t, p.data.runId));
      } catch (e) {
        return fail(e);
      }
    },

    /** Complete event history, page by page. */
    async events(t: string, _u: string, payload: unknown): Promise<Out> {
      const p = z
        .object({
          runId,
          cursor: z.string().max(500).optional(),
          limit: z.number().int().min(1).max(100).optional(),
        })
        .safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'runId required' };
      try {
        await loop.get(t, p.data.runId);
        return { status: 'OK', ...(await loop.eventPage(t, p.data.runId, p.data.cursor, p.data.limit)) };
      } catch (e) {
        return fail(e);
      }
    },

    async list(t: string): Promise<Out> {
      return { status: 'OK', runs: (await loop.list(t)).slice(0, 50).map(summary) };
    },

    async metrics(t: string): Promise<Out> {
      const runs = (await loop.list(t)).slice(0, 50);
      const events = (await Promise.all(runs.map((r) => loop.events(t, r.id)))).flat();
      return { status: 'OK', metrics: loopMetrics(runs, events), procedures: await loop.procedures(t) };
    },

    async trace(t: string, _u: string, payload: unknown): Promise<Out> {
      const p = z.object({ runId: runId.optional() }).safeParse(payload ?? {});
      if (!p.success) return { status: 'INVALID_INPUT', error: 'invalid runId' };
      try {
        const runs = p.data.runId ? [await loop.get(t, p.data.runId)] : (await loop.list(t)).slice(0, 50);
        return { status: 'OK', otlp: toOtlpJson(runs) };
      } catch (e) {
        return fail(e);
      }
    },

    async graph(t: string, u: string, payload: unknown): Promise<Out> {
      const p = z
        .discriminatedUnion('op', [
          z.object({ op: z.literal('timeline'), subject: z.string().min(2).max(120) }),
          z.object({
            op: z.literal('asOf'),
            at: isoDate,
            subject: z.string().max(120).optional(),
            knownAt: isoDate.optional(),
          }),
          z.object({
            op: z.literal('conflicts'),
            subject: z.string().max(120).optional(),
            at: isoDate.optional(),
          }),
          z.object({
            op: z.literal('retrieve'),
            text: z.string().max(300).optional(),
            issueKey: z.string().max(20).optional(),
            at: isoDate.optional(),
          }),
          z.object({ op: z.literal('tombstones') }),
        ])
        .safeParse(payload);
      if (!p.success)
        return { status: 'INVALID_INPUT', error: p.error.issues[0]?.message ?? 'invalid graph query' };
      const q = p.data;
      const g = loop.graph;
      switch (q.op) {
        case 'timeline':
          return { status: 'OK', ...(await readable(t, u, await g.timeline(t, q.subject))) };
        case 'asOf':
          return {
            status: 'OK',
            ...(await readable(
              t,
              u,
              await g.asOf(t, q.at, {
                ...(q.subject ? { subject: q.subject } : {}),
                ...(q.knownAt ? { knownAt: q.knownAt } : {}),
              }),
            )),
          };
        case 'conflicts': {
          const cs = await g.conflicts(t, {
            ...(q.subject ? { subject: q.subject } : {}),
            ...(q.at ? { at: q.at } : {}),
          });
          const ok = await o.deps.canRead(t, u, [
            ...new Set(cs.flatMap((c) => [c.a.provenance.sourceObjectId, c.b.provenance.sourceObjectId])),
          ]);
          const kept = cs.filter(
            (c) => ok.has(c.a.provenance.sourceObjectId) && ok.has(c.b.provenance.sourceObjectId),
          );
          return { status: 'OK', conflicts: kept, withheld: cs.length - kept.length };
        }
        case 'retrieve':
          return {
            status: 'OK',
            ...(await g.retrieve(
              t,
              {
                ...(q.text ? { text: q.text } : {}),
                ...(q.issueKey ? { issueKey: q.issueKey } : {}),
                ...(q.at ? { at: q.at } : {}),
              },
              (ids) => o.deps.canRead(t, u, ids),
            )),
          };
        case 'tombstones':
          return { status: 'OK', tombstones: await g.tombstones(t) };
      }
    },

    async correctFact(t: string, u: string, payload: unknown): Promise<Out> {
      const p = z
        .object({ factId: z.string().regex(/^fact_[a-z0-9]{2,30}$/), reason: z.string().min(3).max(300) })
        .safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'factId and reason required' };
      // Correcting a fact changes the shared record for everyone: administrators only.
      const deniedFix = await admin(t, u);
      if (deniedFix) return deniedFix;
      const f = await loop.graph.correct(t, p.data.factId, u, p.data.reason);
      if (!f) return { status: 'NOT_FOUND', error: 'fact not found' };
      await recordAuditEvent(
        o.audit,
        {
          tenantId: t,
          actor: u,
          action: 'kg_fact_corrected',
          target: f.id,
          result: 'success',
          linkedEvidenceIds: [f.provenance.evidenceId],
          requestFingerprint: await sha256Hex(`${f.id}:${now().toISOString()}`),
        },
        now(),
      );
      return { status: 'OK', fact: f };
    },

    async forget(t: string, u: string, payload: unknown): Promise<Out> {
      const denied = await admin(t, u);
      if (denied) return denied;
      const p = z
        .object({
          sourceObjectId: z
            .string()
            .regex(/^(?:[A-Z][A-Z0-9]{0,9}-\d{1,7}(?::comment:\d{1,5})?|confluence:page:\d{1,20})$/),
          reason: z.string().min(3).max(300),
        })
        .safeParse(payload);
      if (!p.success)
        return {
          status: 'INVALID_INPUT',
          error: 'a Jira issue, comment or Confluence page id and a reason are required',
        };
      const factsBefore = await loop.graph.facts(t);
      const tomb = await loop.graph.forget(t, p.data.sourceObjectId, u, p.data.reason);
      const erasure = await eraseDerived(o.kvs, t, p.data.sourceObjectId, factsBefore);
      await recordAuditEvent(
        o.audit,
        {
          tenantId: t,
          actor: u,
          action: 'kg_source_forgotten',
          target: p.data.sourceObjectId,
          result: 'success',
          linkedEvidenceIds: [],
          requestFingerprint: tomb.factDigest,
        },
        now(),
      );
      return { status: 'OK', tombstone: tomb, erasure };
    },

    /** Storage use per record type (keys and approximate bytes), for quota monitoring. */
    async storage(t: string, u: string): Promise<Out> {
      const denied = await admin(t, u);
      if (denied) return denied;
      const prefixes = [
        'osrun',
        'osev',
        'kgf',
        'kge',
        'kgt',
        'finding',
        'cert',
        'case',
        'proposal',
        'trace',
        'audit',
      ];
      const rows = [];
      for (const prefix of prefixes) {
        const rs = await scan<unknown>(o.kvs, `${prefix}:${t}:`);
        rows.push({
          prefix,
          keys: rs.length,
          bytes: rs.reduce((n, r) => n + JSON.stringify(r.value).length, 0),
        });
      }
      return { status: 'OK', rows, totalBytes: rows.reduce((n, r) => n + r.bytes, 0) };
    },

    /**
     * Retention: delete finished runs (and their events) older than N days.
     * Running or waiting runs are never touched. The audit ledger is kept.
     */
    async purge(t: string, u: string, payload: unknown): Promise<Out> {
      const denied = await admin(t, u);
      if (denied) return denied;
      const p = z.object({ olderThanDays: z.number().int().min(1).max(3650) }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'olderThanDays (1-3650) required' };
      const cutoff = now().getTime() - p.data.olderThanDays * 86_400_000;
      let runs = 0;
      let events = 0;
      for (const r of await loop.list(t)) {
        if (!['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(r.state)) continue;
        if (Date.parse(r.updatedAt) >= cutoff) continue;
        for (const e of await scan<unknown>(o.kvs, `osev:${t}:${r.id}:`)) {
          await o.kvs.delete(e.key);
          events += 1;
        }
        await o.kvs.delete(`osrun:${t}:${r.id}`);
        runs += 1;
      }
      await recordAuditEvent(
        o.audit,
        {
          tenantId: t,
          actor: u,
          action: 'os_retention_purge',
          target: `older-than-${p.data.olderThanDays}d`,
          result: 'success',
          linkedEvidenceIds: [],
          requestFingerprint: await sha256Hex(`purge:${t}:${cutoff}`),
        },
        now(),
      );
      return { status: 'OK', runs, events };
    },

    async governance(t: string, u: string): Promise<Out> {
      return {
        status: 'OK',
        admin: await o.isAdmin(t, u),
        killSwitch: await loop.killSwitch(t),
        capabilities: await loop.capabilities(t),
        policy: BASE_POLICY,
        agents: Object.values(AGENTS),
      };
    },

    async setKillSwitch(t: string, u: string, payload: unknown): Promise<Out> {
      const denied = await admin(t, u);
      if (denied) return denied;
      const p = z.object({ on: z.boolean(), reason: z.string().min(3).max(200) }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'on and reason required' };
      return { status: 'OK', killSwitch: await loop.setKillSwitch(t, u, p.data.on, p.data.reason) };
    },

    async putCapability(t: string, u: string, payload: unknown): Promise<Out> {
      const denied = await admin(t, u);
      if (denied) return denied;
      const p = z
        .object({
          key: z.string().regex(/^[a-z][a-z0-9.-]{2,40}$/),
          description: z.string().max(200).default(''),
          percent: z.number().int().min(0).max(100),
          killed: z.boolean().default(false),
          users: z.array(z.string().max(80)).max(50).default([]),
          teams: z.array(z.string().max(80)).max(50).default([]),
          minScore: z.number().min(0).max(1).default(0.75),
        })
        .safeParse(payload);
      if (!p.success)
        return { status: 'INVALID_INPUT', error: p.error.issues[0]?.message ?? 'invalid capability' };
      const cur = await loop.capability(t, p.data.key);
      const next: Capability = { ...p.data, history: cur?.history ?? [] };
      return {
        status: 'OK',
        capability: await loop.putCapability(
          t,
          u,
          next,
          `${p.data.killed ? 'killed' : `${p.data.percent}%`}${p.data.users.length ? ` +${p.data.users.length} user(s)` : ''}`,
        ),
      };
    },

    /** Evaluate a capability on vs off over the evaluation suite and apply the rollout decision. */
    async evaluateCapability(t: string, u: string, payload: unknown): Promise<Out> {
      const denied = await admin(t, u);
      if (denied) return denied;
      const p = z.object({ key: z.string().regex(/^[a-z][a-z0-9.-]{2,40}$/) }).safeParse(payload);
      if (!p.success) return { status: 'INVALID_INPUT', error: 'key required' };
      // A capability no skill uses does not exist; one with no record is on by default.
      if (!KNOWN_CAPABILITIES.has(p.data.key))
        return { status: 'NOT_FOUND', error: 'no skill uses this capability' };
      const cap: Capability = (await loop.capability(t, p.data.key)) ?? {
        key: p.data.key,
        description: '',
        killed: false,
        percent: 100,
        users: [],
        teams: [],
        minScore: 0.75,
        history: [],
      };
      const { decision, next } = await evaluateRollout(cap, EVAL_CASES, (override) => {
        const s = o.evalStore();
        return {
          kvs: s.kvs,
          audit: s.audit,
          deps: memoryDeps({ kvs: s.kvs, audit: s.audit, corpus: fictionalCorpus() }),
          capabilityOverride: override,
        };
      });
      const saved = await loop.putCapability(t, u, next, `evaluation ${decision.action}: ${decision.reason}`);
      return { status: 'OK', decision, capability: saved };
    },
  };
}

export type OsService = ReturnType<typeof osService>;
