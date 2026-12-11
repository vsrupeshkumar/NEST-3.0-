/**
 * The operating loop's engine: durable runs over KVS.
 *
 * A run is created from a validated intent with a fixed plan. `advance` executes
 * every ready step (in parallel), checkpointing each step's state to KVS
 * before and after it runs. A crash leaves a step marked `running`; the next
 * `advance` (any process) treats it as interrupted and retries it within its
 * budget. Steps that already succeeded never run again.
 *
 * Every step passes the gateway first:
 *   kill switch → capability → exposure + policy (with input constraints)
 *   → budget → (approval, bound to the exact input digest) → single-use grant
 *   → execution with timeout → output trust boundary.
 *
 * Each run keeps its own digest-chained event stream (the episodic memory),
 * and consequential moments (approvals, denials, writes, cancellations, kill
 * switch) also go to the tenant's audit chain.
 */
import type { AuditSink } from '../audit/auditLog';
import { recordAuditEvent } from '../audit/auditLog';
import { digestPayload, sha256Hex } from '../core/digest';
import { sanitizeUntrusted } from '../security/injection';
import { redactPii } from '../security/pii';
import { claimExecution } from '../storage/execLock';
import {
  AGENTS,
  BASE_POLICY,
  capabilityOn,
  decide,
  type Capability,
  type PolicyDecision,
  type PolicyRule,
} from './governance';
import { TemporalGraph } from './kg';
import { intentSchema, planFor, type Intent, type Plan, type PlanStep } from './planner';
import { SKILL_BY_NAME, type OsDeps, type Skill } from './skills';
import { scan, shortId, type OsKvs } from './store';

export type Stage = 'INTENT' | 'CONTEXT' | 'PLAN' | 'AUTHORIZE' | 'EXECUTE' | 'VERIFY' | 'PRESENT' | 'LEARN';

export type RunState = 'RUNNING' | 'AWAITING_APPROVAL' | 'HALTED' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
export type StepStatus =
  | 'pending'
  | 'running'
  | 'awaiting_approval'
  | 'succeeded'
  | 'failed'
  | 'dead'
  | 'skipped'
  | 'blocked'
  | 'rejected'
  | 'cancelled';

export interface Actor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export interface StepState {
  id: string;
  skill: string;
  skillVersion: number;
  agent: string;
  status: StepStatus;
  attempts: number;
  startedAt: string | null;
  endedAt: string | null;
  durationMs: number | null;
  output: Record<string, unknown> | null;
  error: string | null;
  decision: PolicyDecision | null;
  approval: { by: string; at: string; inputDigest: string; note: string } | null;
  pendingInputDigest: string | null;
}

export interface Run {
  id: string;
  tenantId: string;
  intent: Intent;
  plan: Plan;
  state: RunState;
  requestedBy: string;
  assignee: string | null;
  createdAt: string;
  updatedAt: string;
  steps: Record<string, StepState>;
  budget: { maxCalls: number; used: number };
  deadLetters: Array<{ stepId: string; error: string; attempts: number; at: string }>;
  eventCount: number;
  lastDigest: string | null;
  outcome: string | null;
}

export interface RunEvent {
  runId: string;
  seq: number;
  at: string;
  stage: Stage;
  type: string;
  actor: Actor;
  stepId: string | null;
  data: Record<string, unknown>;
  prevDigest: string | null;
  digest: string;
}

export class LoopError extends Error {
  override readonly name = 'LoopError';
  constructor(
    readonly code: 'INVALID_INPUT' | 'NOT_FOUND' | 'FORBIDDEN' | 'CONFLICT',
    message: string,
  ) {
    super(message);
  }
}

const TERMINAL: RunState[] = ['SUCCEEDED', 'FAILED', 'CANCELLED'];
const STEP_DONE: StepStatus[] = [
  'succeeded',
  'skipped',
  'blocked',
  'dead',
  'rejected',
  'cancelled',
  'failed',
];

export interface LoopOptions {
  kvs: OsKvs;
  audit: AuditSink;
  deps: OsDeps;
  now?: () => Date;
  /** Monotonic milliseconds for step durations (injectable for deterministic tests). */
  clockMs?: () => number;
  policy?: PolicyRule[];
  /** Override skill implementations (tests, evaluation of a candidate version). */
  skills?: Skill[];
  /** Force capabilities on/off (evaluation compares a capability on vs off). */
  capabilityOverride?: Record<string, boolean>;
  /** Test seam: called before each step executes. */
  beforeStep?: (run: Run, step: StepState) => void | Promise<void>;
}

/** `$step.path.to.field` → value from a step output; undefined when absent. */
function resolveRef(ref: string, run: Run): { value: unknown; stepId: string; field: string } {
  const [stepId, ...path] = ref.slice(1).split('.');
  let v: unknown = run.steps[stepId!]?.output ?? undefined;
  for (const p of path) v = v && typeof v === 'object' ? (v as Record<string, unknown>)[p] : undefined;
  return { value: v, stepId: stepId!, field: path[0] ?? '' };
}

export class OperatingLoop {
  readonly graph: TemporalGraph;
  private readonly now: () => Date;
  private readonly policy: PolicyRule[];
  private readonly skills: Map<string, Skill>;

  constructor(private readonly o: LoopOptions) {
    this.now = o.now ?? (() => new Date());
    this.graph = new TemporalGraph(o.kvs, this.now);
    this.policy = [...BASE_POLICY, ...(o.policy ?? [])];
    this.skills = new Map(SKILL_BY_NAME);
    for (const s of o.skills ?? []) this.skills.set(s.name, s);
  }

  // ---------------------------------------------------------------- storage

  private runKey(t: string, id: string) {
    return `osrun:${t}:${id}`;
  }

  async get(tenantId: string, runId: string): Promise<Run> {
    const r = (await this.o.kvs.get(this.runKey(tenantId, runId))) as Run | undefined;
    if (!r || r.tenantId !== tenantId) throw new LoopError('NOT_FOUND', 'run not found');
    return r;
  }

  async list(tenantId: string): Promise<Run[]> {
    return (await scan<Run>(this.o.kvs, `osrun:${tenantId}:`))
      .map((r) => r.value)
      .filter((r) => r.tenantId === tenantId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async events(tenantId: string, runId: string): Promise<RunEvent[]> {
    return (await scan<RunEvent>(this.o.kvs, `osev:${tenantId}:${runId}:`))
      .map((r) => r.value)
      .sort((a, b) => a.seq - b.seq);
  }

  /** One page of a run's events in order, with the store's own cursor (complete history, any length). */
  async eventPage(
    tenantId: string,
    runId: string,
    cursor?: string,
    limit = 100,
  ): Promise<{ events: RunEvent[]; nextCursor: string | null }> {
    const page = await this.o.kvs
      .query()
      .where('key', { beginsWith: `osev:${tenantId}:${runId}:` })
      .cursor(cursor)
      .limit(Math.max(1, Math.min(100, limit)))
      .getMany<RunEvent>();
    return {
      events: page.results
        .map((r) => r.value)
        .filter(Boolean)
        .sort((a, b) => a.seq - b.seq),
      nextCursor: page.nextCursor ?? null,
    };
  }

  /** Re-derive every event digest; any edit, deletion or reorder breaks the chain. */
  async verifyEvents(
    tenantId: string,
    runId: string,
  ): Promise<{ valid: boolean; events: number; brokenAt: number | null }> {
    const evs = await this.events(tenantId, runId);
    let prev: string | null = null;
    for (const [i, e] of evs.entries()) {
      const { digest, ...body } = e;
      if (e.seq !== i || e.prevDigest !== prev || (await digestPayload(body)) !== digest)
        return { valid: false, events: evs.length, brokenAt: i };
      prev = digest;
    }
    return { valid: true, events: evs.length, brokenAt: null };
  }

  private async save(run: Run): Promise<void> {
    run.updatedAt = this.now().toISOString();
    await this.o.kvs.set(this.runKey(run.tenantId, run.id), run);
  }

  /** Events of one run are appended strictly in order, even when steps run in parallel. */
  private readonly chains = new Map<string, Promise<void>>();

  private emit(
    run: Run,
    stage: Stage,
    type: string,
    actor: Actor,
    data: Record<string, unknown> = {},
    stepId: string | null = null,
  ): Promise<void> {
    const prev = this.chains.get(run.id) ?? Promise.resolve();
    const next = prev.then(() => this.append(run, stage, type, actor, data, stepId));
    this.chains.set(
      run.id,
      next.catch(() => undefined),
    );
    return next;
  }

  private async append(
    run: Run,
    stage: Stage,
    type: string,
    actor: Actor,
    data: Record<string, unknown> = {},
    stepId: string | null = null,
  ): Promise<void> {
    const body = {
      runId: run.id,
      seq: run.eventCount,
      at: this.now().toISOString(),
      stage,
      type,
      actor,
      stepId,
      data,
      prevDigest: run.lastDigest,
    };
    const digest = await digestPayload(body);
    await this.o.kvs.set(`osev:${run.tenantId}:${run.id}:${String(body.seq).padStart(6, '0')}`, {
      ...body,
      digest,
    });
    run.eventCount += 1;
    run.lastDigest = digest;
  }

  private async audit(
    tenantId: string,
    actor: string,
    action: string,
    target: string,
    result: 'success' | 'failure' | 'denied',
  ) {
    await recordAuditEvent(
      this.o.audit,
      {
        tenantId,
        actor,
        action,
        target,
        result,
        linkedEvidenceIds: [],
        requestFingerprint: await sha256Hex(`${action}:${target}:${this.now().toISOString()}`),
      },
      this.now(),
    );
  }

  /** Serialize work on one run across invocations (same lease as remediation execution). */
  private async withLease<T>(
    tenantId: string,
    runId: string,
    holder: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const lease = await claimExecution(this.o.kvs, tenantId, `run-${runId}`, holder, () =>
      this.now().getTime(),
    );
    if (!lease.ok) throw new LoopError('CONFLICT', `run is busy; retry in ${lease.retryAfterSeconds}s`);
    try {
      return await fn();
    } finally {
      await lease.release();
    }
  }

  // ----------------------------------------------------------- governance

  async killSwitch(tenantId: string): Promise<{ on: boolean; by?: string; reason?: string; at?: string }> {
    return ((await this.o.kvs.get(`oskill:${tenantId}`)) as { on: boolean } | undefined) ?? { on: false };
  }

  async setKillSwitch(tenantId: string, user: string, on: boolean, reason: string) {
    const v = { on, by: user, reason, at: this.now().toISOString() };
    await this.o.kvs.set(`oskill:${tenantId}`, v);
    await this.audit(
      tenantId,
      user,
      on ? 'os_kill_switch_on' : 'os_kill_switch_off',
      'operating-loop',
      'success',
    );
    return v;
  }

  async capabilities(tenantId: string): Promise<Capability[]> {
    return (await scan<Capability>(this.o.kvs, `oscap:${tenantId}:`)).map((r) => r.value);
  }

  async capability(tenantId: string, key: string): Promise<Capability | undefined> {
    return (await this.o.kvs.get(`oscap:${tenantId}:${key}`)) as Capability | undefined;
  }

  async putCapability(tenantId: string, user: string, c: Capability, change: string): Promise<Capability> {
    const next: Capability = {
      ...c,
      history: [...c.history, { at: this.now().toISOString(), by: user, change }].slice(-50),
    };
    await this.o.kvs.set(`oscap:${tenantId}:${c.key}`, next);
    await this.audit(tenantId, user, 'os_capability_changed', `${c.key}: ${change}`, 'success');
    return next;
  }

  private async enabledFor(tenantId: string, user: string, key: string): Promise<boolean> {
    if (this.o.capabilityOverride && key in this.o.capabilityOverride) return this.o.capabilityOverride[key]!;
    return capabilityOn(await this.capability(tenantId, key), user);
  }

  private policyFor(step: PlanStep, input: Record<string, unknown>): PolicyDecision {
    const skill = this.skills.get(step.skill);
    if (!skill) return { effect: 'deny', ruleIds: ['UNKNOWN-SKILL'], reason: `no skill ${step.skill}` };
    return decide(this.policy, {
      agent: skill.agent,
      skill: skill.name,
      access: skill.access,
      consequential: skill.consequential,
      input,
    });
  }

  // ---------------------------------------------------------------- start

  async start(tenantId: string, user: string, rawIntent: unknown): Promise<Run> {
    const parsed = intentSchema.safeParse(rawIntent);
    if (!parsed.success)
      throw new LoopError('INVALID_INPUT', parsed.error.issues[0]?.message ?? 'invalid intent');
    const intent = parsed.data;
    const plan = planFor(intent);
    const createdAt = this.now().toISOString();
    const id = shortId('run', tenantId, user, createdAt, JSON.stringify(intent), String(Math.random()));
    const run: Run = {
      id,
      tenantId,
      intent,
      plan,
      state: 'RUNNING',
      requestedBy: user,
      assignee: null,
      createdAt,
      updatedAt: createdAt,
      steps: Object.fromEntries(
        plan.steps.map((s) => {
          const skill = this.skills.get(s.skill);
          return [
            s.id,
            {
              id: s.id,
              skill: s.skill,
              skillVersion: skill?.version ?? 0,
              agent: skill ? AGENTS[skill.agent].id : 'unknown',
              status: 'pending' as StepStatus,
              attempts: 0,
              startedAt: null,
              endedAt: null,
              durationMs: null,
              output: null,
              error: null,
              decision: null,
              approval: null,
              pendingInputDigest: null,
            },
          ];
        }),
      ),
      budget: { maxCalls: 30, used: 0 },
      deadLetters: [],
      eventCount: 0,
      lastDigest: null,
      outcome: null,
    };
    const human: Actor = { kind: 'human', id: user };
    await this.emit(run, 'INTENT', 'intent_received', human, { intent });
    await this.emit(
      run,
      'PLAN',
      'plan_created',
      { kind: 'agent', id: AGENTS.planning.id },
      {
        template: plan.template,
        steps: plan.steps.map((s) => ({ id: s.id, skill: s.skill, dependsOn: s.dependsOn })),
      },
    );
    await this.save(run);
    return run;
  }

  // -------------------------------------------------------------- advance

  /** Execute every ready step until the run finishes or waits (approval, kill switch). */
  async advance(tenantId: string, user: string, runId: string): Promise<Run> {
    return this.withLease(tenantId, runId, user, async () => {
      const run = await this.get(tenantId, runId);
      if (TERMINAL.includes(run.state)) return run;

      const kill = await this.killSwitch(tenantId);
      if (kill.on) {
        if (run.state !== 'HALTED') {
          run.state = 'HALTED';
          await this.emit(
            run,
            'AUTHORIZE',
            'run_halted',
            { kind: 'system', id: 'kill-switch' },
            { reason: kill.reason },
          );
          await this.save(run);
        }
        return run;
      }
      if (run.state === 'HALTED') run.state = 'RUNNING';

      // Interrupted steps (process died mid-step) go back to pending within their retry budget.
      for (const s of Object.values(run.steps)) {
        if (s.status !== 'running') continue;
        const skill = this.skills.get(s.skill);
        const max = (skill?.retries ?? 0) + 1;
        await this.emit(
          run,
          'EXECUTE',
          'step_interrupted',
          { kind: 'system', id: 'recovery' },
          { attempts: s.attempts },
          s.id,
        );
        if (s.attempts < max) s.status = 'pending';
        else this.deadLetter(run, s, 'interrupted with no retries left');
      }

      for (let round = 0; round < run.plan.steps.length + 2; round++) {
        // Dependents of a step that did not succeed can never run; this cascades.
        for (let changed = true; changed;) {
          changed = false;
          for (const p of run.plan.steps) {
            const st = run.steps[p.id]!;
            if (st.status !== 'pending') continue;
            const blocker = p.dependsOn.find((d) =>
              ['dead', 'rejected', 'cancelled', 'failed', 'blocked'].includes(run.steps[d]!.status),
            );
            if (!blocker) continue;
            st.status = 'blocked';
            st.error = `dependency ${blocker} did not succeed`;
            changed = true;
            await this.emit(
              run,
              'EXECUTE',
              'step_blocked',
              { kind: 'system', id: 'engine' },
              { reason: st.error },
              p.id,
            );
          }
        }
        const ready = run.plan.steps.filter((p) => {
          const st = run.steps[p.id]!;
          return (
            st.status === 'pending' &&
            p.dependsOn.every(
              (d) => run.steps[d]?.status === 'succeeded' || run.steps[d]?.status === 'skipped',
            )
          );
        });
        if (ready.length === 0) break;
        await Promise.all(ready.map((p) => this.runStep(run, p)));
        await this.save(run);
      }

      await this.settle(run);
      await this.save(run);
      return run;
    });
  }

  private deadLetter(run: Run, s: StepState, error: string) {
    s.status = 'dead';
    s.error = error;
    s.endedAt = this.now().toISOString();
    run.deadLetters.push({ stepId: s.id, error, attempts: s.attempts, at: s.endedAt });
  }

  private resolveInput(
    run: Run,
    p: PlanStep,
  ): { input: Record<string, unknown>; missing: string[]; untrusted: string[] } {
    const missing: string[] = [];
    const untrusted: string[] = [];
    const walk = (v: unknown): unknown => {
      if (typeof v === 'string' && v.startsWith('$')) {
        const r = resolveRef(v, run);
        const src = this.skills.get(run.steps[r.stepId]?.skill ?? '');
        if (src?.untrustedFields.includes(r.field)) untrusted.push(v);
        if (r.value === undefined || r.value === null) missing.push(v);
        return r.value ?? undefined;
      }
      if (Array.isArray(v)) return v.map(walk);
      if (v && typeof v === 'object')
        return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
      return v;
    };
    return { input: walk(p.input) as Record<string, unknown>, missing, untrusted };
  }

  private async runStep(run: Run, p: PlanStep): Promise<void> {
    const s = run.steps[p.id]!;
    const skill = this.skills.get(p.skill);
    const agentActor: Actor = { kind: 'agent', id: s.agent };
    const engine: Actor = { kind: 'system', id: 'gateway' };
    if (!skill) {
      this.deadLetter(run, s, `unknown skill ${p.skill}`);
      return;
    }

    // Trust boundary: text read from sources never becomes another step's input.
    const { input, missing, untrusted } = this.resolveInput(run, p);
    if (untrusted.length) {
      s.decision = {
        effect: 'deny',
        ruleIds: ['TRUST-BOUNDARY'],
        reason: `untrusted output ${untrusted.join(', ')} cannot be an input`,
      };
      await this.emit(run, 'AUTHORIZE', 'step_denied', engine, { ...s.decision }, p.id);
      await this.audit(run.tenantId, s.agent, 'os_step_denied', `${run.id}/${p.id}`, 'denied');
      this.deadLetter(run, s, s.decision.reason);
      return;
    }
    if (missing.length && p.skipIfMissing) {
      s.status = 'skipped';
      s.error = `nothing to do: ${missing.join(', ')} not produced`;
      await this.emit(run, 'PLAN', 'step_skipped', engine, { reason: s.error }, p.id);
      return;
    }
    const valid = skill.input.safeParse(input);
    if (!valid.success) {
      this.deadLetter(run, s, `input rejected: ${valid.error.issues[0]?.message ?? 'invalid'}`);
      await this.emit(run, 'AUTHORIZE', 'step_input_rejected', engine, { error: s.error }, p.id);
      return;
    }

    // Gate 1: capability (exposure for this requester).
    if (skill.capability && !(await this.enabledFor(run.tenantId, run.requestedBy, skill.capability))) {
      this.deadLetter(run, s, `capability ${skill.capability} is off for this requester`);
      await this.emit(run, 'AUTHORIZE', 'step_denied', engine, { capability: skill.capability }, p.id);
      return;
    }
    // Gate 2: policy decision on this exact call.
    const decision = this.policyFor(p, valid.data);
    s.decision = decision;
    if (decision.effect === 'deny') {
      await this.emit(run, 'AUTHORIZE', 'step_denied', engine, { ...decision }, p.id);
      await this.audit(run.tenantId, s.agent, 'os_step_denied', `${run.id}/${p.id}`, 'denied');
      this.deadLetter(run, s, decision.reason);
      return;
    }
    const inputDigest = await digestPayload({ skill: skill.name, version: skill.version, input: valid.data });
    if (decision.effect === 'require_approval' && s.approval?.inputDigest !== inputDigest) {
      if (s.status !== 'awaiting_approval') {
        s.status = 'awaiting_approval';
        s.pendingInputDigest = inputDigest;
        await this.emit(
          run,
          'AUTHORIZE',
          'step_awaiting_approval',
          engine,
          { inputDigest, input: valid.data, rules: decision.ruleIds },
          p.id,
        );
      }
      return;
    }
    if (run.budget.used >= run.budget.maxCalls) {
      this.deadLetter(run, s, 'run budget exhausted');
      await this.emit(run, 'AUTHORIZE', 'step_denied', engine, { reason: 'budget' }, p.id);
      return;
    }

    // Single-use grant, bound to the input digest, checked right before execution.
    const grantKey = `osgrant:${run.tenantId}:${run.id}:${p.id}:${s.attempts + 1}`;
    const grant = {
      runId: run.id,
      stepId: p.id,
      agent: s.agent,
      skill: skill.name,
      inputDigest,
      onBehalfOf: run.requestedBy,
      expiresAt: new Date(this.now().getTime() + 60_000).toISOString(),
      used: false,
    };
    await this.o.kvs.set(grantKey, grant);
    await this.emit(
      run,
      'AUTHORIZE',
      'step_authorized',
      engine,
      { rules: decision.ruleIds, inputDigest, grant: grantKey },
      p.id,
    );

    // Idempotency for writes: a write that already happened is never repeated.
    const idemKey = `osidem:${run.tenantId}:${run.id}:${p.id}`;
    if (skill.access === 'write') {
      const prior = (await this.o.kvs.get(idemKey)) as { output: Record<string, unknown> } | undefined;
      if (prior) {
        s.status = 'succeeded';
        s.output = prior.output;
        await this.emit(run, 'EXECUTE', 'step_deduplicated', engine, {}, p.id);
        return;
      }
    }

    s.status = 'running';
    s.attempts += 1;
    s.startedAt = this.now().toISOString();
    run.budget.used += 1;
    await this.emit(
      run,
      'EXECUTE',
      'step_started',
      agentActor,
      { attempt: s.attempts, skill: skill.name, version: skill.version },
      p.id,
    );
    await this.save(run); // checkpoint: a crash from here on is recoverable
    await this.o.beforeStep?.(run, s);

    const stored = (await this.o.kvs.get(grantKey)) as typeof grant | undefined;
    if (
      !stored ||
      stored.used ||
      stored.inputDigest !== inputDigest ||
      stored.expiresAt < this.now().toISOString()
    ) {
      this.deadLetter(run, s, 'execution grant invalid');
      await this.emit(run, 'AUTHORIZE', 'step_denied', engine, { reason: 'grant' }, p.id);
      return;
    }
    await this.o.kvs.set(grantKey, { ...stored, used: true });

    // Which implementation variant this requester gets (progressive rollout of a new version).
    const variantOn = skill.variantCapability
      ? await this.enabledFor(run.tenantId, run.requestedBy, skill.variantCapability)
      : false;
    const t0 = (this.o.clockMs ?? Date.now)();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const out = await Promise.race([
        skill.run(valid.data, {
          tenantId: run.tenantId,
          requester: run.requestedBy,
          runId: run.id,
          stepId: p.id,
          idempotencyKey: `${run.id}:${p.id}`,
          now: this.now,
          deps: this.o.deps,
          graph: this.graph,
          enabled: (cap) => cap === skill.variantCapability && variantOn,
          previewPolicy: () =>
            run.plan.steps.map((ps) => ({
              stepId: ps.id,
              skill: ps.skill,
              decision: this.policyFor(ps, ps.input),
            })),
        }),
        new Promise<never>((_, rej) => {
          timer = setTimeout(() => rej(new Error(`timed out after ${skill.timeoutMs} ms`)), skill.timeoutMs);
        }),
      ]);
      // Output boundary: untrusted fields are sanitized and PII-redacted before they are stored.
      for (const f of skill.untrustedFields) if (f in out) out[f] = scrub(out[f], run.tenantId);
      s.output = out;
      s.status = 'succeeded';
      if (skill.access === 'write') {
        await this.o.kvs.set(idemKey, { output: out, at: this.now().toISOString() });
        await this.audit(
          run.tenantId,
          `${s.agent} for ${run.requestedBy}`,
          'os_write_executed',
          `${run.id}/${p.id}`,
          'success',
        );
      }
      await this.emit(
        run,
        skill.agent === 'verification' ? 'VERIFY' : 'EXECUTE',
        'step_succeeded',
        agentActor,
        { summary: summarize(out) },
        p.id,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const nonRetryable = (err as { nonRetryable?: boolean }).nonRetryable === true;
      s.error = message;
      if (!nonRetryable && s.attempts < skill.retries + 1) {
        s.status = 'pending';
        await this.emit(
          run,
          'EXECUTE',
          'step_retry_scheduled',
          agentActor,
          { error: message, attempt: s.attempts },
          p.id,
        );
      } else {
        this.deadLetter(run, s, message);
        await this.emit(
          run,
          nonRetryable ? 'VERIFY' : 'EXECUTE',
          'step_dead',
          agentActor,
          { error: message, attempts: s.attempts },
          p.id,
        );
      }
    } finally {
      if (timer) clearTimeout(timer);
      s.endedAt = this.now().toISOString();
      s.durationMs = (this.o.clockMs ?? Date.now)() - t0;
    }
  }

  private async settle(run: Run): Promise<void> {
    const steps = Object.values(run.steps);
    const system: Actor = { kind: 'system', id: 'engine' };
    if (steps.some((s) => s.status === 'awaiting_approval')) {
      if (run.state !== 'AWAITING_APPROVAL') {
        run.state = 'AWAITING_APPROVAL';
        await this.emit(run, 'AUTHORIZE', 'run_awaiting_approval', system, {
          steps: steps.filter((s) => s.status === 'awaiting_approval').map((s) => s.id),
        });
      }
      return;
    }
    if (!steps.every((s) => STEP_DONE.includes(s.status))) return;
    const bad = steps.filter((s) => ['dead', 'rejected'].includes(s.status));
    run.state = bad.length ? 'FAILED' : 'SUCCEEDED';
    run.outcome = bad.length
      ? `${bad.map((s) => `${s.id}: ${s.error ?? s.status}`).join('; ')}`
      : `${steps.filter((s) => s.status === 'succeeded').length} step(s) succeeded, ${steps.filter((s) => s.status === 'skipped').length} skipped`;
    await this.emit(run, 'VERIFY', bad.length ? 'run_failed' : 'run_succeeded', system, {
      outcome: run.outcome,
    });
    await this.learn(run);
  }

  /** Procedural memory: how often each workflow template has worked for this tenant. */
  private async learn(run: Run): Promise<void> {
    const key = `osproc:${run.tenantId}:${run.plan.template}`;
    const cur = ((await this.o.kvs.get(key)) as ProcedureStats | undefined) ?? {
      template: run.plan.template,
      runs: 0,
      succeeded: 0,
      failed: 0,
      lastRunId: null,
    };
    const next: ProcedureStats = {
      ...cur,
      runs: cur.runs + 1,
      succeeded: cur.succeeded + (run.state === 'SUCCEEDED' ? 1 : 0),
      failed: cur.failed + (run.state === 'FAILED' ? 1 : 0),
      lastRunId: run.id,
    };
    await this.o.kvs.set(key, next);
    await this.emit(run, 'LEARN', 'procedure_updated', { kind: 'system', id: 'engine' }, { ...next });
  }

  async procedures(tenantId: string): Promise<ProcedureStats[]> {
    return (await scan<ProcedureStats>(this.o.kvs, `osproc:${tenantId}:`)).map((r) => r.value);
  }

  // ------------------------------------------------------------- humans

  /** Approve or reject a waiting step. The requester can never approve their own run's writes. */
  async approve(
    tenantId: string,
    user: string,
    runId: string,
    stepId: string,
    approve: boolean,
    note = '',
  ): Promise<Run> {
    return this.withLease(tenantId, runId, user, async () => {
      const run = await this.get(tenantId, runId);
      const s = run.steps[stepId];
      if (!s) throw new LoopError('NOT_FOUND', 'step not found');
      if (s.status !== 'awaiting_approval' || !s.pendingInputDigest)
        throw new LoopError('CONFLICT', `step is ${s.status}, not awaiting approval`);
      if (user === run.requestedBy) {
        await this.audit(tenantId, user, 'os_self_approval_refused', `${runId}/${stepId}`, 'denied');
        throw new LoopError(
          'FORBIDDEN',
          'separation of duties: the person who started the run cannot approve its writes',
        );
      }
      if (user.startsWith('agent:')) throw new LoopError('FORBIDDEN', 'agents cannot approve');
      const human: Actor = { kind: 'human', id: user };
      if (approve) {
        s.approval = {
          by: user,
          at: this.now().toISOString(),
          inputDigest: s.pendingInputDigest,
          note: note.slice(0, 300),
        };
        s.status = 'pending';
        run.state = 'RUNNING';
        await this.emit(
          run,
          'AUTHORIZE',
          'step_approved',
          human,
          { inputDigest: s.pendingInputDigest, note },
          stepId,
        );
        await this.audit(tenantId, user, 'os_step_approved', `${runId}/${stepId}`, 'success');
      } else {
        s.status = 'rejected';
        s.error = `rejected by ${user}${note ? `: ${note.slice(0, 300)}` : ''}`;
        s.endedAt = this.now().toISOString();
        run.state = 'RUNNING';
        await this.emit(run, 'AUTHORIZE', 'step_rejected', human, { note }, stepId);
        await this.audit(tenantId, user, 'os_step_rejected', `${runId}/${stepId}`, 'denied');
      }
      await this.save(run);
      return run;
    });
  }

  async cancel(tenantId: string, user: string, runId: string, reason: string): Promise<Run> {
    return this.withLease(tenantId, runId, user, async () => {
      const run = await this.get(tenantId, runId);
      if (TERMINAL.includes(run.state)) throw new LoopError('CONFLICT', `run already ${run.state}`);
      for (const s of Object.values(run.steps))
        if (['pending', 'awaiting_approval'].includes(s.status)) s.status = 'cancelled';
      run.state = 'CANCELLED';
      run.outcome = `cancelled by ${user}: ${reason.slice(0, 200)}`;
      await this.emit(run, 'EXECUTE', 'run_cancelled', { kind: 'human', id: user }, { reason });
      await this.audit(tenantId, user, 'os_run_cancelled', runId, 'success');
      await this.save(run);
      return run;
    });
  }

  /** Shared workspace: comments and assignment are persisted events on the run. */
  async comment(tenantId: string, user: string, runId: string, text: string): Promise<Run> {
    const clean = sanitizeUntrusted(redactPii(text.slice(0, 1000), tenantId).text, 'run comment').safeText;
    if (!clean.trim()) throw new LoopError('INVALID_INPUT', 'empty comment');
    return this.withLease(tenantId, runId, user, async () => {
      const run = await this.get(tenantId, runId);
      await this.emit(run, 'PRESENT', 'comment', { kind: 'human', id: user }, { text: clean });
      await this.save(run);
      return run;
    });
  }

  async assign(tenantId: string, user: string, runId: string, assignee: string | null): Promise<Run> {
    return this.withLease(tenantId, runId, user, async () => {
      const run = await this.get(tenantId, runId);
      run.assignee = assignee;
      await this.emit(run, 'PRESENT', 'assigned', { kind: 'human', id: user }, { assignee });
      await this.save(run);
      return run;
    });
  }
}

export interface ProcedureStats {
  template: string;
  runs: number;
  succeeded: number;
  failed: number;
  lastRunId: string | null;
}

function scrub(v: unknown, tenantId: string): unknown {
  if (typeof v === 'string') return sanitizeUntrusted(redactPii(v, tenantId).text, 'skill output').safeText;
  if (Array.isArray(v)) return v.map((x) => scrub(x, tenantId));
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrub(x, tenantId)]));
  return v;
}

function summarize(out: Record<string, unknown>): Record<string, unknown> {
  const s: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(out)) {
    if (typeof v === 'number' || typeof v === 'boolean' || v === null) s[k] = v;
    else if (typeof v === 'string') s[k] = v.length > 80 ? `${v.slice(0, 80)}…` : v;
    else if (Array.isArray(v)) s[k] = `${v.length} item(s)`;
  }
  return s;
}
