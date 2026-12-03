/** Finding 17: with injected clocks, a run is reproducible to the byte. */
import { OperatingLoop } from '../../src/os/engine';
import { memoryDeps } from '../../src/os/memoryDeps';
import { fictionalCorpus } from '../../src/os/corpus';
import { InMemoryOsKvs } from '../../src/os/memoryKvs';
import { KvsAuditRepository } from '../../src/storage/auditStore';

async function runOnce() {
  let t = Date.parse('2026-06-01T00:00:00Z');
  let ms = 0;
  const now = () => new Date((t += 1000));
  const kvs = new InMemoryOsKvs();
  const audit = new KvsAuditRepository(kvs as never);
  const loop = new OperatingLoop({
    kvs,
    audit,
    deps: memoryDeps({ kvs, audit, corpus: fictionalCorpus(), now }),
    now,
    clockMs: () => (ms += 5),
  });
  const r = await loop.start('t', 'alice', { kind: 'investigate', issueKey: 'OPS-12' });
  const done = await loop.advance('t', 'alice', r.id);
  const steps = Object.values(done.steps).map((s) => ({
    id: s.id,
    status: s.status,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    durationMs: s.durationMs,
    output: s.output,
  }));
  const ledger = (await audit.readAll('t')).map((e) => [e.timestamp, e.requestFingerprint]);
  return { steps, ledger };
}

describe('deterministic time', () => {
  it('two runs with the same injected clocks produce identical step and audit records', async () => {
    const a = await runOnce();
    const b = await runOnce();
    expect(a.steps.length).toBeGreaterThan(5);
    expect(b).toEqual(a);
    expect(a.steps.every((s) => s.durationMs === null || s.durationMs % 5 === 0)).toBe(true);
    expect(a.ledger.every(([ts]) => String(ts).startsWith('2026-06-01'))).toBe(true);
  });
});
