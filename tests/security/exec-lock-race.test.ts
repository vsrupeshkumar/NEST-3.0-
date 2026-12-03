/**
 * Finding 11: the execution lock must be atomic. Concurrent claimants on a
 * store that enforces create-if-absent (as @forge/kvs does) — exactly one wins,
 * even when every read happens before any write lands.
 */
import { claimExecution, EXEC_LOCK_TTL_MS } from '../../src/storage/execLock';
import { InMemoryOsKvs } from '../../src/os/memoryKvs';

/** Store that yields between every operation, so claimants interleave maximally. */
class InterleavingKvs extends InMemoryOsKvs {
  override async get(k: string) {
    await new Promise((r) => setTimeout(r, 0));
    return super.get(k);
  }
  override async set(k: string, v: unknown, o?: { keyPolicy?: string }) {
    await new Promise((r) => setTimeout(r, 0));
    return super.set(k, v, o);
  }
}

describe('claimExecution is atomic', () => {
  it('lets exactly one of 20 concurrent claimants win', async () => {
    const kvs = new InterleavingKvs();
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => claimExecution(kvs, 't', 'p1', `u${i}`, () => 1000, `n${i}`)),
    );
    expect(results.filter((r) => r.ok).length).toBe(1);
  });

  it('lets exactly one contender take over an expired claim', async () => {
    const kvs = new InterleavingKvs();
    const first = await claimExecution(kvs, 't', 'p2', 'old', () => 0, 'old');
    expect(first.ok).toBe(true);
    const later = () => EXEC_LOCK_TTL_MS + 1;
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => claimExecution(kvs, 't', 'p2', `u${i}`, later, `m${i}`)),
    );
    expect(results.filter((r) => r.ok).length).toBe(1);
  });

  it('refuses while a live claim is held, and frees on release', async () => {
    const kvs = new InMemoryOsKvs();
    const a = await claimExecution(kvs, 't', 'p3', 'a', () => 0, 'a');
    const b = await claimExecution(kvs, 't', 'p3', 'b', () => 10, 'b');
    expect(b).toMatchObject({ ok: false, heldBy: 'a' });
    if (a.ok) await a.release();
    expect((await claimExecution(kvs, 't', 'p3', 'b', () => 20, 'b')).ok).toBe(true);
  });
});
