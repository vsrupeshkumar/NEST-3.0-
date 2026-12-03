/** B-09: appends read a tail pointer instead of the whole chain, and stay verifiable. */
import { recordAuditEvent, verifyAuditChain } from '../../src/audit/auditLog';
import { KvsAuditRepository } from '../../src/storage/auditStore';
import { FakeKvs } from '../helpers/fakeKvs';

const req = (i: number) => ({
  tenantId: 't1',
  actor: 'u',
  action: `a${i}`,
  target: 'x',
  result: 'success' as const,
  linkedEvidenceIds: [],
  requestFingerprint: `f${i}`,
});

describe('audit tail pointer', () => {
  it('appends in O(1) reads and the chain verifies', async () => {
    const kvs = new FakeKvs();
    const repo = new KvsAuditRepository(kvs as never);
    let scans = 0;
    const readAll = repo.readAll.bind(repo);
    repo.readAll = async (t) => {
      scans += 1;
      return readAll(t);
    };
    for (let i = 0; i < 30; i++)
      await recordAuditEvent(repo, req(i), new Date(Date.UTC(2026, 11, 3, 0, 0, i)));
    expect(scans).toBe(1); // only the very first write had no pointer
    expect(await verifyAuditChain(repo as never, 't1')).toBe(true);
    expect((await repo.readAll('t1')).length).toBe(30);
  });

  it('falls back to the full chain when the pointer is missing or names an unknown event', async () => {
    const kvs = new FakeKvs();
    const repo = new KvsAuditRepository(kvs as never);
    for (let i = 0; i < 3; i++)
      await recordAuditEvent(repo, req(i), new Date(Date.UTC(2026, 11, 3, 0, 0, i)));
    const tail = kvs.data.get('audit-tail:t1') as { event: { id: string } };
    kvs.data.set('audit-tail:t1', { ...tail, event: { ...tail.event, id: 'audit_forged' } });
    expect(await repo.readTail('t1')).toBeNull();
    await recordAuditEvent(repo, req(3), new Date(Date.UTC(2026, 11, 3, 0, 0, 3)));
    kvs.data.delete('audit-tail:t1');
    await recordAuditEvent(repo, req(4), new Date(Date.UTC(2026, 11, 3, 0, 0, 4)));
    expect(await verifyAuditChain(repo as never, 't1')).toBe(true);
    expect(await repo.readTail('other')).toBeNull();
  });
});
