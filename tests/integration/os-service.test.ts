/**
 * The operating loop's resolver surface (shared by Forge and the sandbox):
 * input validation, separation of duties, administrator gating, permission-
 * filtered graph reads, the isolated evaluation store, and the Forge deps'
 * mapping onto the product's existing analysis / proposal / audit functions.
 */
import { osService } from '../../src/os/service';
import { memoryDeps } from '../../src/os/memoryDeps';
import { fictionalCorpus } from '../../src/os/corpus';
import { InMemoryOsKvs } from '../../src/os/memoryKvs';
import { KvsAuditRepository } from '../../src/storage/auditStore';
import { forgeOsDeps, withBackoff, type OsCore } from '../../src/resolvers/os';
import { scan } from '../../src/os/store';

const T = 'tenant-s';

function setup() {
  const kvs = new InMemoryOsKvs();
  const audit = new KvsAuditRepository(kvs as never);
  const evalStores: InMemoryOsKvs[] = [];
  const svc = osService({
    kvs,
    audit,
    deps: memoryDeps({ kvs, audit, corpus: fictionalCorpus() }),
    isAdmin: async (_t, u) => u === 'admin',
    evalStore: () => {
      const m = new InMemoryOsKvs();
      evalStores.push(m);
      return { kvs: m, audit: new KvsAuditRepository(m as never) };
    },
  });
  return { kvs, audit, svc, evalStores };
}

describe('osService', () => {
  it('runs a sentence end to end: plan, approval by a second person, verified draft', async () => {
    const { svc } = setup();
    const started = (await svc.start(T, 'alice', { text: 'investigate PAY-142' })) as any;
    expect(started.status).toBe('OK');
    expect(started.run.state).toBe('AWAITING_APPROVAL');
    expect(started.view.components[0]).toMatchObject({ type: 'approval', stepId: 'draft' });
    expect(started.chain.valid).toBe(true);

    const self = await svc.approve(T, 'alice', { runId: started.run.id, stepId: 'draft', approve: true });
    expect(self.status).toBe('FORBIDDEN');

    const ok = (await svc.approve(T, 'bob', {
      runId: started.run.id,
      stepId: 'draft',
      approve: true,
    })) as any;
    expect(ok.status).toBe('OK');
    expect(ok.run.state).toBe('SUCCEEDED');
    expect(ok.run.steps.confirm.status).toBe('succeeded');

    const list = (await svc.list(T)) as any;
    expect(list.runs[0]).toMatchObject({ id: started.run.id, state: 'SUCCEEDED', waiting: [] });
    const m = (await svc.metrics(T)) as any;
    expect(m.metrics.runs).toBe(1);
    expect(m.metrics.humanInterventions).toBe(1);
    const tr = (await svc.trace(T, 'alice', { runId: started.run.id })) as any;
    expect(tr.otlp.resourceSpans[0].scopeSpans[0].spans.length).toBeGreaterThan(3);
  });

  it('validates every payload and explains an unparseable sentence', async () => {
    const { svc } = setup();
    expect((await svc.start(T, 'a', { text: 'make coffee' })) as any).toMatchObject({
      status: 'INVALID_INPUT',
      suggestions: expect.arrayContaining(['investigate PAY-142']),
    });
    expect((await svc.advance(T, 'a', { runId: '../x' })).status).toBe('INVALID_INPUT');
    expect(
      (await svc.approve(T, 'a', { runId: 'run_abc', stepId: 'DROP TABLE', approve: true })).status,
    ).toBe('INVALID_INPUT');
    expect((await svc.get(T, 'a', { runId: 'run_nope' })).status).toBe('NOT_FOUND');
    expect((await svc.graph(T, 'a', { op: 'asOf', at: 'yesterday' })).status).toBe('INVALID_INPUT');
    expect((await svc.forget(T, 'admin', { sourceObjectId: 'rm -rf', reason: 'bad id' })).status).toBe(
      'INVALID_INPUT',
    );
  });

  it('governance controls need an administrator; the kill switch halts runs', async () => {
    const { svc } = setup();
    expect((await svc.setKillSwitch(T, 'alice', { on: true, reason: 'incident' })).status).toBe('FORBIDDEN');
    expect((await svc.putCapability(T, 'alice', { key: 'repair.exact', percent: 0 })).status).toBe(
      'FORBIDDEN',
    );
    expect((await svc.forget(T, 'alice', { sourceObjectId: 'PAY-142', reason: 'gdpr' })).status).toBe(
      'FORBIDDEN',
    );
    expect((await svc.evaluateCapability(T, 'alice', { key: 'repair.exact' })).status).toBe('FORBIDDEN');

    expect((await svc.setKillSwitch(T, 'admin', { on: true, reason: 'incident 7' })).status).toBe('OK');
    const r = (await svc.start(T, 'alice', { text: 'health check' })) as any;
    expect(r.run.state).toBe('HALTED');
    const g = (await svc.governance(T, 'alice')) as any;
    expect(g).toMatchObject({ admin: false, killSwitch: { on: true, by: 'admin', reason: 'incident 7' } });
  });

  it('graph reads are filtered by what the asker can read, and forgetting leaves a tombstone', async () => {
    const { svc } = setup();
    await svc.start(T, 'alice', { text: 'investigate PAY-142' });
    const all = (await svc.graph(T, 'alice', { op: 'timeline', subject: 'high-value transfers' })) as any;
    const restricted = (await svc.graph(T, 'restricted-user', {
      op: 'timeline',
      subject: 'high-value transfers',
    })) as any;
    expect(all.facts.length).toBeGreaterThan(0);
    expect(restricted.withheld).toBeGreaterThan(0);
    expect(restricted.facts.length).toBe(all.facts.length - restricted.withheld);
    expect(restricted.facts.some((f: any) => f.provenance.sourceObjectId === 'PAY-142:comment:2')).toBe(
      false,
    );

    const fid = all.facts[0].id;
    // Finding 12: correcting the shared record is an administrator action, enforced server-side.
    expect((await svc.correctFact(T, 'alice', { factId: fid, reason: 'misread' })).status).toBe('FORBIDDEN');
    expect((await svc.correctFact(T, 'admin', { factId: fid, reason: 'misread' })).status).toBe('OK');

    const f = (await svc.forget(T, 'admin', {
      sourceObjectId: 'PAY-142:comment:0',
      reason: 'erasure request',
    })) as any;
    expect(f.status).toBe('OK');
    expect(f.tombstone.factCount).toBeGreaterThan(0);
    const t = (await svc.graph(T, 'alice', { op: 'tombstones' })) as any;
    expect(t.tombstones[0]).toMatchObject({ sourceObjectId: 'PAY-142:comment:0', by: 'admin' });
  });

  it('capability evaluation runs on an isolated store and never touches tenant data', async () => {
    const { svc, kvs, evalStores } = setup();
    await svc.putCapability(T, 'admin', { key: 'repair.exact', percent: 25 });
    const before = kvs.dump().length;
    const r = (await svc.evaluateCapability(T, 'admin', { key: 'repair.exact' })) as any;
    expect(r.status).toBe('OK');
    expect(['advanced', 'held', 'rolled_back']).toContain(r.decision.action);
    expect(evalStores.length).toBeGreaterThan(0);
    // Only the capability record and the audit entry changed in the tenant's store.
    const runs = await scan(kvs, `osrun:${T}:`);
    expect(runs.length).toBe(0);
    expect(kvs.dump().length - before).toBeLessThanOrEqual(3);
    expect((await svc.evaluateCapability(T, 'admin', { key: 'nope.cap' })).status).toBe('NOT_FOUND');
    // A capability a skill uses but nobody configured is evaluated from its default (on).
    const fresh = setup();
    const d = (await fresh.svc.evaluateCapability(T, 'admin', { key: 'repair.exact' })) as any;
    expect(d.status).toBe('OK');
    expect(d.capability.history.at(-1).change).toMatch(/^evaluation /);
  });
});

describe('erasure (finding 13)', () => {
  it('forgetting a source removes every derived record that quotes it', async () => {
    const { svc, kvs } = setup();
    const r = (await svc.start(T, 'alice', { text: 'investigate PAY-142' })) as any;
    await svc.approve(T, 'bob', { runId: r.run.id, stepId: 'draft', approve: true });
    const quote = 'High-value transfers';
    const holding = () =>
      kvs
        .dump()
        .filter(([k, v]) => !k.startsWith('audit') && v.includes(quote))
        .map(([k]) => k.split(':')[0]);
    expect(holding().length).toBeGreaterThan(3);

    const f = (await svc.forget(T, 'admin', { sourceObjectId: 'PAY-142', reason: 'erasure request' })) as any;
    expect(f.status).toBe('OK');
    expect(f.erasure.removed.finding).toBeGreaterThan(0);
    expect(f.erasure.removed.cert).toBeGreaterThan(0);
    expect(f.erasure.removed.proposal).toBeGreaterThan(0);
    expect(f.erasure.removed.osrun).toBe(1);
    expect(holding()).toEqual([]);
    // The audit ledger still verifies: it was never rewritten, and holds no source text.
    expect(kvs.dump().filter(([k, v]) => k.startsWith('audit') && v.includes(quote))).toEqual([]);
  });
});

describe('InMemoryOsKvs', () => {
  it('clones values and pages prefix queries with real cursors', async () => {
    const k = new InMemoryOsKvs();
    const v = { a: [1] };
    await k.set('x:1', v);
    v.a.push(2);
    expect(await k.get('x:1')).toEqual({ a: [1] });
    for (let i = 0; i < 250; i++) await k.set(`p:${String(i).padStart(3, '0')}`, i);
    await k.set('q:1', 1);
    const page = await k.query().where('key', { beginsWith: 'p:' }).cursor(undefined).limit(100).getMany();
    expect(page.results.length).toBe(100);
    expect(page.nextCursor).toBe('p:099');
    const all = await scan(k as never, 'p:');
    expect(all.length).toBe(250);
    expect(new Set(all.map((r) => r.key)).size).toBe(250);
  });
});

describe('forgeOsDeps', () => {
  it('maps the loop onto the product functions and checks readability per issue or page', async () => {
    const store = new InMemoryOsKvs();
    const calls: string[] = [];
    const core: OsCore = {
      async investigate(_t, _u, key, onEvidence) {
        calls.push(`investigate:${key}`);
        onEvidence([], [], { e1: 'Dana' });
        return {
          status: 'CONSISTENT',
          findings: [],
          sources: { skipped: [{ source: 'confluence', id: '77', reason: 'forbidden' }] },
        };
      },
      async prepare(_t, _u, p) {
        calls.push(`prepare:${JSON.stringify(p)}`);
        return { status: 'OK', proposalId: 'prop-1' };
      },
      async verifyAudit() {
        return { valid: true, eventCount: 3 };
      },
    };
    const readable = async (id: string) => id === 'PAY-142' || id === 'confluence:page:9';
    const deps = forgeOsDeps(core, store as never, readable);
    const a = await deps.analyzeIssue('t', 'u', 'PAY-142');
    expect(a).toMatchObject({
      status: 'CONSISTENT',
      authors: { e1: 'Dana' },
      skipped: [{ source: 'confluence', id: '77' }],
    });
    expect((await deps.prepareProposal('t', 'u', { caseId: 'c1', findingId: 'f1' })).proposalId).toBe(
      'prop-1',
    );
    expect(calls[1]).toContain('"operation":"add_decision_reference"');
    const ok = await deps.canRead('t', 'u', [
      'PAY-142',
      'PAY-142:comment:3',
      'OPS-1',
      'confluence:page:9',
      'confluence:page:8',
    ]);
    expect([...ok].sort()).toEqual(['PAY-142', 'PAY-142:comment:3', 'confluence:page:9']);
    expect(await deps.verifyAudit('t')).toEqual({ valid: true, eventCount: 3 });
    expect(await deps.proposalExists('t', 'prop-x')).toBe(false);
  });
});

describe('event history (finding 23)', () => {
  it('pages the complete history with cursors and reports truncation', async () => {
    const { svc } = setup();
    const r = (await svc.start(T, 'alice', { text: 'investigate PAY-142' })) as any;
    for (let i = 0; i < 300; i++) await svc.comment(T, 'alice', { runId: r.run.id, text: `note ${i}` });
    const g = (await svc.get(T, 'alice', { runId: r.run.id })) as any;
    expect(g.eventsTruncated).toBe(true);
    expect(g.events.length).toBe(300);
    const all: any[] = [];
    let cursor: string | undefined;
    do {
      const p = (await svc.events(T, 'alice', { runId: r.run.id, ...(cursor ? { cursor } : {}) })) as any;
      expect(p.status).toBe('OK');
      all.push(...p.events);
      cursor = p.nextCursor ?? undefined;
    } while (cursor);
    expect(all.length).toBe(g.eventsTotal);
    expect(all.map((e) => e.seq)).toEqual(Array.from({ length: all.length }, (_, i) => all[0].seq + i));
    expect((await svc.events(T, 'alice', { runId: 'run_missing' })).status).toBe('NOT_FOUND');
  });
});

describe('retention and storage (finding 24)', () => {
  it('purges only finished runs older than the window, admin only, and reports storage', async () => {
    let clock = Date.parse('2026-01-01T00:00:00Z');
    const kvs = new InMemoryOsKvs();
    const audit = new KvsAuditRepository(kvs as never);
    const svc = osService({
      kvs,
      audit,
      deps: memoryDeps({ kvs, audit, corpus: fictionalCorpus() }),
      isAdmin: async (_t, u) => u === 'admin',
      now: () => new Date(clock),
      evalStore: () => ({
        kvs: new InMemoryOsKvs(),
        audit: new KvsAuditRepository(new InMemoryOsKvs() as never),
      }),
    });
    const done = (await svc.start(T, 'alice', { text: 'health check' })) as any;
    const waiting = (await svc.start(T, 'alice', { text: 'investigate PAY-142' })) as any;
    expect(done.run.state).toBe('SUCCEEDED');
    expect(waiting.run.state).toBe('AWAITING_APPROVAL');
    clock += 40 * 86_400_000;
    expect((await svc.purge(T, 'alice', { olderThanDays: 30 })).status).toBe('FORBIDDEN');
    const r = (await svc.purge(T, 'admin', { olderThanDays: 30 })) as any;
    expect(r).toMatchObject({ status: 'OK', runs: 1 });
    expect(r.events).toBeGreaterThan(0);
    expect((await svc.get(T, 'alice', { runId: done.run.id })).status).toBe('NOT_FOUND');
    expect((await svc.get(T, 'alice', { runId: waiting.run.id })).status).toBe('OK');
    const st = (await svc.storage(T, 'admin')) as any;
    expect(st.rows.find((x: any) => x.prefix === 'osrun').keys).toBe(1);
    expect(st.totalBytes).toBeGreaterThan(0);
  });
});

describe('permission checks are complete (finding 18)', () => {
  it('checks every source, never stopping at a cap, with bounded concurrency', async () => {
    let inFlight = 0;
    let peak = 0;
    const checked: string[] = [];
    const readable = async (id: string) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight -= 1;
      checked.push(id);
      return Number(id.split('-')[1]) % 2 === 0;
    };
    const deps = forgeOsDeps({} as OsCore, new InMemoryOsKvs() as never, readable);
    const ids = Array.from({ length: 100 }, (_, i) => `PAY-${i + 1}`);
    const ok = await deps.canRead('t', 'u', ids);
    expect(checked.length).toBe(100);
    expect(peak).toBeLessThanOrEqual(6);
    expect(ok.size).toBe(50);
    expect(ok.has('PAY-100')).toBe(true);
  });
});

describe('tenant-wide limits and backoff (finding 25)', () => {
  it('fails closed when the shared tenant budget is spent', async () => {
    const store = new InMemoryOsKvs();
    const deps = forgeOsDeps({} as OsCore, store as never, async () => true);
    const ids = Array.from({ length: 320 }, (_, i) => `OPS-${i + 1}`);
    const ok = await deps.canRead('t', 'u', ids);
    expect(ok.size).toBeLessThanOrEqual(305);
    expect(ok.size).toBeGreaterThanOrEqual(300);
  });

  it('retries 429 with backoff honoring Retry-After, then gives up', async () => {
    const waits: number[] = [];
    let calls = 0;
    const r = await withBackoff(
      async () => {
        calls += 1;
        return { ok: false, status: 429, headers: { get: () => '2' } };
      },
      async (ms) => {
        waits.push(ms);
      },
      () => 1,
    );
    expect(calls).toBe(3);
    expect(r.status).toBe(429);
    expect(waits).toEqual([2000, 2000]);
    let n = 0;
    const ok = await withBackoff(
      async () => (++n < 2 ? { ok: false, status: 503 } : { ok: true, status: 200 }),
      async () => undefined,
      () => 0,
    );
    expect(ok.status).toBe(200);
  });
});
