import { claimExecution, EXEC_LOCK_TTL_MS } from '../../src/storage/execLock';
import { FakeKvs } from '../helpers/fakeKvs';

describe('execution claim lock (B-06)', () => {
  it('lets one claim through, refuses a concurrent one, releases, and expires', async () => {
    const kvs = new FakeKvs();
    let t = 1_000_000;
    const now = () => t;
    const a = await claimExecution(kvs, 't1', 'p1', 'alice', now, 'n-a');
    expect(a.ok).toBe(true);
    const b = await claimExecution(kvs, 't1', 'p1', 'bob', now, 'n-b');
    expect(b).toMatchObject({ ok: false, heldBy: 'alice' });
    // Other tenants and proposals are independent.
    expect((await claimExecution(kvs, 't2', 'p1', 'bob', now, 'n-c')).ok).toBe(true);
    expect((await claimExecution(kvs, 't1', 'p2', 'bob', now, 'n-d')).ok).toBe(true);
    if (a.ok) await a.release();
    expect((await claimExecution(kvs, 't1', 'p1', 'bob', now, 'n-e')).ok).toBe(true);
    // An abandoned claim expires.
    t += EXEC_LOCK_TTL_MS + 1;
    expect((await claimExecution(kvs, 't1', 'p1', 'carol', now, 'n-f')).ok).toBe(true);
  });

  it('refuses when the read-back shows another writer won', async () => {
    const kvs = new FakeKvs();
    const racing = {
      get: (k: string) => kvs.get(k),
      delete: (k: string) => kvs.delete(k),
      set: async (k: string, v: unknown) => {
        await kvs.set(k, v);
        await kvs.set(k, { ...(v as object), nonce: 'other', holder: 'bob' });
      },
    };
    expect(await claimExecution(racing, 't1', 'p1', 'alice', () => 0, 'mine')).toMatchObject({
      ok: false,
      heldBy: 'bob',
    });
  });
});
