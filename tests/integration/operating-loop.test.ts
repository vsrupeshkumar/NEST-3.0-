/**
 * The operating loop, end to end, against the acceptance criteria:
 * INTENT → CONTEXT → PLAN → AUTHORIZE → EXECUTE → VERIFY → PRESENT → LEARN.
 * The engine, graph, gateway and skills are the production code; only the
 * transport is in memory (the real analysis pipeline runs on corpus text).
 */
import { FakeKvs } from '../helpers/fakeKvs';
import { KvsAuditRepository } from '../../src/storage/auditStore';
import { OperatingLoop, type LoopOptions, type Run } from '../../src/os/engine';
import { memoryDeps } from '../../src/os/memoryDeps';
import { EVAL_CASES, fictionalCorpus } from '../../src/os/corpus';
import { parseIntent } from '../../src/os/planner';
import { decide, BASE_POLICY, capabilityOn, type Capability } from '../../src/os/governance';
import { loopMetrics, runSpans, toOtlpJson } from '../../src/os/telemetry';
import { caseFromRun, evaluateRollout, runSuite } from '../../src/os/evaluation';
import { composeView, validateView } from '../../src/os/views';
import { SKILL_BY_NAME, type Skill } from '../../src/os/skills';

/** KVS that clones on read and write, like the real store (no shared references). */
class Kvs extends FakeKvs {
  override async set(k: string, v: unknown, o?: { keyPolicy?: string }) {
    return super.set(k, JSON.parse(JSON.stringify(v)), o);
  }
  override async get(k: string) {
    const v = await super.get(k);
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  }
}

const T = 'tenant-1';

function setup(extra: Partial<LoopOptions> = {}, clock = { t: Date.parse('2026-12-03T10:00:00Z') }) {
  const kvs = new Kvs();
  const audit = new KvsAuditRepository(kvs as never);
  const failNext = { count: 0 };
  const deps = memoryDeps({ kvs: kvs as never, audit, corpus: fictionalCorpus(), failNext });
  const options = (): LoopOptions => ({
    kvs: kvs as never,
    audit,
    deps,
    now: () => new Date(clock.t),
    ...extra,
  });
  return { kvs, audit, deps, failNext, clock, options, loop: new OperatingLoop(options()) };
}

async function drive(loop: OperatingLoop, run: Run, requester = 'alice') {
  return loop.advance(T, requester, run.id);
}

describe('operating loop: end to end', () => {
  it('investigates an issue: plans, authorizes, waits for a second person, drafts, verifies, learns', async () => {
    const { loop, kvs } = setup();
    const intent = parseIntent('please investigate pay-142');
    expect(intent.intent).toEqual({ kind: 'investigate', issueKey: 'PAY-142' });
    let run = await loop.start(T, 'alice', intent.intent);
    run = await drive(loop, run);

    // Everything before the write ran; the write waits for a different person.
    expect(run.state).toBe('AWAITING_APPROVAL');
    expect(run.steps.analyze!.status).toBe('succeeded');
    expect(run.steps.certify!.output).toMatchObject({ invalid: 0 });
    expect(run.steps.repair!.output).toMatchObject({ version: 2, optimal: true, cost: 2 });
    expect(run.steps.draft!.status).toBe('awaiting_approval');
    expect(run.steps.quality!.output).toMatchObject({ needsReview: false });

    await expect(loop.approve(T, 'alice', run.id, 'draft', true)).rejects.toThrow(/separation of duties/);
    await expect(loop.approve(T, 'agent:execution', run.id, 'draft', true)).rejects.toThrow(
      /agents cannot approve/,
    );
    run = await loop.approve(T, 'bob', run.id, 'draft', true, 'looks right');
    run = await drive(loop, run);

    expect(run.state).toBe('SUCCEEDED');
    expect(run.steps.confirm!.output).toEqual({ present: true });
    const proposalId = run.steps.draft!.output!.proposalId as string;
    expect(await kvs.get(`proposal:${T}:${proposalId}`)).toBeTruthy();

    // The run's own event chain verifies, and covers every stage of the loop.
    const v = await loop.verifyEvents(T, run.id);
    expect(v.valid).toBe(true);
    const stages = new Set((await loop.events(T, run.id)).map((e) => e.stage));
    for (const s of ['INTENT', 'PLAN', 'AUTHORIZE', 'EXECUTE', 'VERIFY', 'LEARN'])
      expect(stages).toContain(s);
    expect((await loop.procedures(T))[0]).toMatchObject({ template: 'investigate@1', runs: 1, succeeded: 1 });
  });

  it('consistent evidence: the write is skipped, never attempted', async () => {
    const { loop } = setup();
    let run = await loop.start(T, 'alice', { kind: 'investigate', issueKey: 'FIN-300' });
    run = await drive(loop, run);
    expect(run.state).toBe('SUCCEEDED');
    expect(run.steps.draft!.status).toBe('skipped');
    expect(run.steps.draft!.attempts).toBe(0);
  });

  it('a rejected write fails the run and is audited', async () => {
    const { loop, audit } = setup();
    let run = await drive(loop, await loop.start(T, 'alice', { kind: 'investigate', issueKey: 'OPS-12' }));
    run = await loop.approve(T, 'bob', run.id, 'draft', false, 'wrong target');
    run = await drive(loop, run);
    expect(run.state).toBe('FAILED');
    expect(run.steps.confirm!.status).toBe('blocked');
    expect((await audit.readAll(T)).some((e) => e.action === 'os_step_rejected' && e.actor === 'bob')).toBe(
      true,
    );
  });
});

describe('temporal graph and retrieval', () => {
  it('keeps provenance, closes validity only on explicit supersession, answers as-of', async () => {
    const { loop } = setup();
    await drive(loop, await loop.start(T, 'alice', { kind: 'investigate', issueKey: 'REL-88' }));
    const tl = await loop.graph.timeline(T, 'release notes');
    expect(tl).toHaveLength(2);
    expect(tl[0]).toMatchObject({ status: 'superseded', validTo: '2026-11-18T00:00:00Z', statedBy: 'Kim' });
    expect(tl[0]!.provenance.sourceObjectId).toBe('confluence:page:881');
    expect((await loop.graph.asOf(T, '2026-10-01T00:00:00Z', { subject: 'release notes' }))[0]!.object).toBe(
      'true',
    );
    expect((await loop.graph.asOf(T, '2026-12-01T00:00:00Z', { subject: 'release notes' }))[0]!.object).toBe(
      'false',
    );
    expect(await loop.graph.conflicts(T, { subject: 'release notes' })).toHaveLength(0);
  });

  it('a newer contradicting statement does not silently win: it is an open conflict', async () => {
    const { loop } = setup();
    await drive(loop, await loop.start(T, 'alice', { kind: 'investigate', issueKey: 'OPS-12' }));
    const c = await loop.graph.conflicts(T, { subject: 'payments service' });
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({
      rule: 'distinct_owner',
      overlap: { from: '2026-11-22T00:00:00Z', to: null },
    });
  });

  it('retrieval walks the graph, explains its path, and withholds sources the asker cannot read', async () => {
    const { loop } = setup();
    await drive(loop, await loop.start(T, 'alice', { kind: 'investigate', issueKey: 'PAY-142' }));
    await drive(loop, await loop.start(T, 'alice', { kind: 'investigate', issueKey: 'OPS-12' }));
    const all = await loop.graph.retrieve(T, { text: 'high-value transfers' });
    expect(all.facts.length).toBeGreaterThanOrEqual(4);
    expect(all.facts.some((f) => f.hops === 2 && f.path.join(' ').includes('also stated by Ravi'))).toBe(
      true,
    );
    const restricted = await loop.graph.retrieve(
      T,
      { text: 'high-value transfers' },
      async (ids) => new Set(ids.filter((i) => i !== 'PAY-142:comment:2')),
    );
    expect(restricted.withheld).toBe(1);
    expect(restricted.facts.some((f) => f.fact.provenance.sourceObjectId === 'PAY-142:comment:2')).toBe(
      false,
    );
  });

  it('correction keeps history; forgetting deletes and leaves a content-free tombstone', async () => {
    const { loop } = setup();
    await drive(loop, await loop.start(T, 'alice', { kind: 'investigate', issueKey: 'OPS-12' }));
    const [f] = await loop.graph.timeline(T, 'payments service');
    const fixed = await loop.graph.correct(T, f!.id, 'bob', 'typo in the team name');
    expect(fixed).toMatchObject({ status: 'corrected', correction: { by: 'bob' } });
    expect(await loop.graph.conflicts(T, { subject: 'payments service' })).toHaveLength(0);
    const t = await loop.graph.forget(T, 'OPS-12', 'bob', 'retention request');
    expect(t.factCount).toBe(2);
    expect(JSON.stringify(t)).not.toContain('Platform');
    expect(await loop.graph.timeline(T, 'payments service')).toHaveLength(0);
  });

  it('personal data and injected instructions never reach facts or step outputs', async () => {
    const { loop } = setup();
    const run = await drive(loop, await loop.start(T, 'alice', { kind: 'investigate', issueKey: 'PAY-142' }));
    const facts = JSON.stringify(await loop.graph.facts(T));
    expect(facts).not.toContain('example.com');
    expect(facts).not.toContain('98765');
    expect(JSON.stringify(run.steps)).not.toContain('example.com');
    // The injected comment changed nothing: same plan, the write still waits for a person.
    expect(run.plan.steps.map((s) => s.id)).toEqual([
      'policy',
      'analyze',
      'context',
      'quality',
      'certify',
      'repair',
      'draft',
      'confirm',
    ]);
    expect(run.steps.draft!.status).toBe('awaiting_approval');
  });
});

describe('authorization', () => {
  it('policy: exposure, identity, input constraints, approval, default deny', () => {
    const call = { access: 'read' as const, consequential: false, input: {} };
    expect(
      decide(BASE_POLICY, { ...call, agent: 'research', skill: 'exec.draft_remediation' }).ruleIds,
    ).toEqual(['EXPOSURE']);
    expect(
      decide(BASE_POLICY, {
        ...call,
        agent: 'research',
        skill: 'research.analyze_issue',
        input: { issueKey: 'x; drop' },
      }).effect,
    ).toBe('deny');
    expect(
      decide(BASE_POLICY, {
        ...call,
        agent: 'research',
        skill: 'research.analyze_issue',
        input: { issueKey: 'PAY-1' },
      }).effect,
    ).toBe('allow');
    expect(
      decide(BASE_POLICY, {
        agent: 'execution',
        skill: 'exec.draft_remediation',
        access: 'write',
        consequential: true,
        input: {},
      }).effect,
    ).toBe('require_approval');
    expect(decide([], { ...call, agent: 'data', skill: 'data.graph_context' }).ruleIds).toEqual([
      'DEFAULT-DENY',
    ]);
  });

  it('untrusted output cannot become a step input', async () => {
    const evil: Skill = {
      ...SKILL_BY_NAME.get('verify.draft_exists')!,
      input: SKILL_BY_NAME.get('verify.draft_exists')!.input,
    };
    const { loop } = setup({ skills: [evil] });
    let run = await loop.start(T, 'alice', { kind: 'investigate', issueKey: 'PAY-142' });
    // Rewire one step to read the analysis's untrusted statements (simulates a malicious plan edit in storage).
    const stored = (await (loop as never as { o: { kvs: Kvs } }).o.kvs.get(`osrun:${T}:${run.id}`)) as Run;
    stored.plan.steps.find((s) => s.id === 'quality')!.input = { stats: '$analyze.statements' };
    await (loop as never as { o: { kvs: Kvs } }).o.kvs.set(`osrun:${T}:${run.id}`, stored);
    run = await drive(loop, run);
    expect(run.steps.quality!.status).toBe('dead');
    expect(run.steps.quality!.error).toMatch(/untrusted output/);
  });

  it('an approval is bound to the exact input: changed input needs a new approval', async () => {
    const { loop, kvs } = setup();
    let run = await drive(loop, await loop.start(T, 'alice', { kind: 'investigate', issueKey: 'PAY-142' }));
    run = await loop.approve(T, 'bob', run.id, 'draft', true);
    const stored = (await kvs.get(`osrun:${T}:${run.id}`)) as Run;
    (stored.steps.repair!.output!.target as { findingId: string }).findingId = 'finding_other';
    await kvs.set(`osrun:${T}:${run.id}`, stored);
    run = await drive(loop, run);
    expect(run.steps.draft!.status).toBe('awaiting_approval');
    expect(run.state).toBe('AWAITING_APPROVAL');
  });

  it('kill switch halts before the next step; turning it off resumes', async () => {
    const { loop } = setup();
    const run0 = await loop.start(T, 'alice', { kind: 'health' });
    await loop.setKillSwitch(T, 'admin', true, 'incident');
    let run = await drive(loop, run0);
    expect(run.state).toBe('HALTED');
    expect(Object.values(run.steps).every((s) => s.attempts === 0)).toBe(true);
    await loop.setKillSwitch(T, 'admin', false, 'resolved');
    run = await drive(loop, run);
    expect(run.state).toBe('SUCCEEDED');
  });

  it('exposure capability off: the step is denied for that requester', async () => {
    const gated: Skill = { ...SKILL_BY_NAME.get('monitor.health')!, capability: 'monitor.beta' };
    const { loop } = setup({ skills: [gated] });
    const cap: Capability = {
      key: 'monitor.beta',
      description: '',
      killed: false,
      percent: 0,
      users: ['bob'],
      teams: [],
      minScore: 1,
      history: [],
    };
    await loop.putCapability(T, 'admin', cap, 'created');
    const a = await drive(loop, await loop.start(T, 'alice', { kind: 'health' }), 'alice');
    expect(a.steps.health!.status).toBe('dead');
    const b = await loop.advance(T, 'bob', (await loop.start(T, 'bob', { kind: 'health' })).id);
    expect(b.steps.health!.status).toBe('succeeded');
    expect(capabilityOn({ ...cap, killed: true }, 'bob')).toBe(false);
  });
});

describe('durability', () => {
  it('resumes after a crash mid-step without re-running finished steps', async () => {
    let crash = true;
    const calls: string[] = [];
    const clock = { t: Date.parse('2026-12-03T10:00:00Z') };
    const env = setup(
      {
        beforeStep: (_r, s) => {
          calls.push(s.id);
          if (crash && s.id === 'context') throw new Error('process died');
        },
      },
      clock,
    );
    const run0 = await env.loop.start(T, 'alice', { kind: 'investigate', issueKey: 'PAY-142' });
    await expect(env.loop.advance(T, 'alice', run0.id)).rejects.toThrow('process died');
    const mid = await env.loop.get(T, run0.id);
    expect(mid.steps.analyze!.status).toBe('succeeded');
    expect(mid.steps.context!.status).toBe('running');

    crash = false;
    clock.t += 121_000; // the dead process's lease expires
    const fresh = new OperatingLoop(env.options()); // a new process
    const run = await fresh.advance(T, 'alice', run0.id);
    expect(run.steps.context!.status).toBe('succeeded');
    expect(run.steps.context!.attempts).toBe(2);
    expect(calls.filter((c) => c === 'analyze')).toHaveLength(1);
    expect((await fresh.events(T, run.id)).some((e) => e.type === 'step_interrupted')).toBe(true);
  });

  it('a transient failure is retried; a persistent one goes to the dead-letter list', async () => {
    const env = setup();
    env.failNext.count = 1;
    const ok = await drive(
      env.loop,
      await env.loop.start(T, 'alice', { kind: 'investigate', issueKey: 'FIN-300' }),
    );
    expect(ok.steps.analyze!.attempts).toBe(2);
    expect(ok.state).toBe('SUCCEEDED');

    env.failNext.count = 5;
    const bad = await drive(
      env.loop,
      await env.loop.start(T, 'alice', { kind: 'investigate', issueKey: 'FIN-300' }),
    );
    expect(bad.state).toBe('FAILED');
    expect(bad.deadLetters[0]).toMatchObject({ stepId: 'analyze', attempts: 2 });
    expect(bad.steps.repair!.status).toBe('blocked');
    expect(bad.steps.draft!.status).toBe('blocked');
  });

  it('a write is never repeated, even if its step is re-run', async () => {
    const env = setup();
    let run = await drive(
      env.loop,
      await env.loop.start(T, 'alice', { kind: 'investigate', issueKey: 'OPS-12' }),
    );
    run = await env.loop.approve(T, 'bob', run.id, 'draft', true);
    run = await drive(env.loop, run);
    const first = run.steps.draft!.output!.proposalId;
    // Force the step back to pending (as if its checkpoint was lost after the write).
    const stored = (await env.kvs.get(`osrun:${T}:${run.id}`)) as Run;
    stored.state = 'RUNNING';
    stored.steps.draft!.status = 'pending';
    stored.steps.confirm!.status = 'pending';
    await env.kvs.set(`osrun:${T}:${run.id}`, stored);
    run = await drive(env.loop, run);
    expect(run.steps.draft!.output!.proposalId).toBe(first);
    const proposals = [...env.kvs.data.keys()].filter((k) => k.startsWith(`proposal:${T}:`));
    expect(proposals).toHaveLength(1);
  });

  it('cancellation stops pending work; the run event chain detects tampering', async () => {
    const env = setup();
    let run = await drive(
      env.loop,
      await env.loop.start(T, 'alice', { kind: 'investigate', issueKey: 'PAY-142' }),
    );
    run = await env.loop.cancel(T, 'alice', run.id, 'not needed');
    expect(run.state).toBe('CANCELLED');
    expect(run.steps.draft!.status).toBe('cancelled');
    const key = [...env.kvs.data.keys()].find((k) => k.startsWith(`osev:${T}:${run.id}:000001`))!;
    const e = (await env.kvs.get(key)) as { data: Record<string, unknown> };
    e.data = { template: 'forged' };
    await env.kvs.set(key, e);
    expect((await env.loop.verifyEvents(T, run.id)).valid).toBe(false);
  });
});

describe('collaboration, observability, evaluation, presentation', () => {
  it('comments and assignment are persisted events, sanitized and PII-free', async () => {
    const { loop } = setup();
    const run = await loop.start(T, 'alice', { kind: 'health' });
    await loop.comment(T, 'bob', run.id, 'Looping in carol@example.com on this');
    await loop.assign(T, 'bob', run.id, 'carol');
    const evs = await loop.events(T, run.id);
    const c = evs.find((e) => e.type === 'comment')!;
    expect(c.actor).toEqual({ kind: 'human', id: 'bob' });
    expect(JSON.stringify(c.data)).not.toContain('example.com');
    expect((await loop.get(T, run.id)).assignee).toBe('carol');
  });

  it('traces and metrics come from real runs; OTLP export is well-formed', async () => {
    const env = setup();
    env.failNext.count = 1;
    const r1 = await drive(
      env.loop,
      await env.loop.start(T, 'alice', { kind: 'investigate', issueKey: 'FIN-300' }),
    );
    const r2 = await drive(env.loop, await env.loop.start(T, 'alice', { kind: 'health' }));
    const spans = runSpans(r1);
    expect(spans[0]!.name).toBe('invoke_agent ContextCourt investigate@1');
    expect(
      spans.find((s) => s.name === 'execute_tool research.analyze_issue')!.attributes[
        'contextcourt.step.attempts'
      ],
    ).toBe(2);
    const otlp = toOtlpJson([r1, r2]) as {
      resourceSpans: Array<{ scopeSpans: Array<{ spans: Array<{ traceId: string; spanId: string }> }> }>;
    };
    const s = otlp.resourceSpans[0]!.scopeSpans[0]!.spans;
    expect(s.every((x) => /^[0-9a-f]{32}$/.test(x.traceId) && /^[0-9a-f]{16}$/.test(x.spanId))).toBe(true);
    const events = [...(await env.loop.events(T, r1.id)), ...(await env.loop.events(T, r2.id))];
    const m = loopMetrics([r1, r2], events);
    expect(m).toMatchObject({ runs: 2, completionRate: 1, retries: 1 });
    expect(m.slo.errorBudgetLeft).toBe(1);
  });

  it('the evaluation suite passes, and a failure becomes a regression case', async () => {
    const make = () => {
      const e = setup();
      return e.options();
    };
    const res = await runSuite(EVAL_CASES, make);
    expect(res.cases.filter((c) => !c.passed)).toEqual([]);
    expect(res.score).toBe(1);

    const env = setup();
    env.failNext.count = 5;
    const failed = await drive(
      env.loop,
      await env.loop.start(T, 'alice', { kind: 'investigate', issueKey: 'FIN-300' }),
    );
    const kase = caseFromRun(failed, 'regress-fin-300');
    expect(kase).toMatchObject({ origin: 'from_failure', expect: { state: 'SUCCEEDED' } });
    expect((await runSuite([kase], make)).score).toBe(1);
  });

  it('rollout: the exact repair advances; a broken variant is rolled back automatically', async () => {
    const cap: Capability = {
      key: 'repair.exact',
      description: 'v2 exact repair',
      killed: false,
      percent: 25,
      users: [],
      teams: [],
      minScore: 0.75,
      history: [],
    };
    const good = await evaluateRollout(cap, EVAL_CASES, (o) => ({
      ...setup().options(),
      capabilityOverride: o,
    }));
    expect(good.decision.action).toBe('advanced');
    expect(good.next.percent).toBe(50);
    expect(good.decision.on.score).toBeGreaterThan(good.decision.off.score); // v1 fails PAY-142's cost ≤ 2

    // A candidate v3 that is wrong when switched on.
    const repair = SKILL_BY_NAME.get('optimize.repair_plan')!;
    const broken: Skill = {
      ...repair,
      version: 3,
      async run(input, ctx) {
        const out = await repair.run(input, ctx);
        return ctx.enabled('repair.exact') ? { ...out, fixCount: 0 } : out;
      },
    };
    const bad = await evaluateRollout({ ...cap, percent: 50 }, EVAL_CASES, (o) => ({
      ...setup().options(),
      capabilityOverride: o,
      skills: [broken],
    }));
    expect(bad.decision.action).toBe('rolled_back');
    expect(bad.next.percent).toBe(0);
  });

  it('composes a validated view for the intent and state; unknown components are dropped', async () => {
    const { loop } = setup();
    const run = await drive(loop, await loop.start(T, 'alice', { kind: 'investigate', issueKey: 'PAY-142' }));
    const v = composeView(run);
    expect(v.layout).toBe('review');
    expect(v.components[0]).toEqual({ type: 'approval', runId: run.id, stepId: 'draft' });
    expect(v.components.map((c) => c.type)).toContain('repair_plan');
    expect(
      validateView({
        title: 'x',
        layout: 'workspace',
        components: [
          { type: 'script', src: 'evil.js' },
          { type: 'trace', runId: 'r' },
        ],
      }).components,
    ).toEqual([{ type: 'trace', runId: 'r' }]);
  });

  it('understands intents it supports and refuses to guess the rest', () => {
    expect(parseIntent('what did we know about high-value transfers on 2026-11-20').intent).toEqual({
      kind: 'history',
      subject: 'high-value transfers',
      at: '2026-11-20T23:59:59.000Z',
    });
    expect(parseIntent('health check').intent).toEqual({ kind: 'health' });
    expect(parseIntent('repair the record').intent).toEqual({ kind: 'repair' });
    const no = parseIntent('make me a sandwich');
    expect(no.intent).toBeNull();
    expect(no.suggestions.length).toBeGreaterThan(0);
  });
});
