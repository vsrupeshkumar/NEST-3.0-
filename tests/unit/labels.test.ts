import { labelStats, type StoredLabel } from '../../src/core/labels';
import { labsCore } from '../../src/labs/core';
import { FakeKvs } from '../helpers/fakeKvs';

const L = (findingId: string, type: string, label: 'correct' | 'false_alarm', by: string): StoredLabel => ({
  tenantId: 't',
  findingId,
  type: type as StoredLabel['type'],
  status: 'VERIFIED_CONTRADICTION',
  label,
  labeledBy: by,
  labeledAt: '2026-12-03T00:00:00Z',
});

describe('finding labels', () => {
  it('computes majority verdicts and Wilson-bounded precision per type', () => {
    const s = labelStats([
      L('f1', 'direct_semantic_contradiction', 'correct', 'a'),
      L('f1', 'direct_semantic_contradiction', 'false_alarm', 'b'), // tie → false alarm
      L('f2', 'direct_semantic_contradiction', 'correct', 'a'),
      L('f3', 'ownership_inconsistency', 'correct', 'a'),
    ]);
    expect(s.overall).toMatchObject({ n: 3, correct: 2, falseAlarms: 1 });
    expect(s.overall.precision).toBeCloseTo(2 / 3, 6);
    expect(s.overall.interval!.lo).toBeLessThan(2 / 3);
    expect(s.overall.interval!.hi).toBeGreaterThan(2 / 3);
    expect(s.byType.map((r) => [r.key, r.n])).toEqual([
      ['direct_semantic_contradiction', 2],
      ['ownership_inconsistency', 1],
    ]);
    expect(s.labelers).toBe(2);
    expect(labelStats([]).overall.precision).toBeNull();
  });

  it('labels only stored, same-tenant findings; one current label per person; audited', async () => {
    const kvs = new FakeKvs();
    await kvs.set('finding:t:f1', {
      findingId: 'f1',
      tenantId: 't',
      type: 'direct_semantic_contradiction',
      status: 'VERIFIED_CONTRADICTION',
    });
    await kvs.set('finding:x:f9', {
      findingId: 'f9',
      tenantId: 'x',
      type: 'direct_semantic_contradiction',
      status: 'VERIFIED_CONTRADICTION',
    });
    const core = labsCore(kvs as never);
    expect((await core.labelFinding('t', 'a', { findingId: 'f1', label: 'maybe' })).status).toBe(
      'INVALID_INPUT',
    );
    expect((await core.labelFinding('t', 'a', { findingId: 'f9', label: 'correct' })).status).toBe(
      'NOT_FOUND',
    );
    await core.labelFinding('t', 'a', { findingId: 'f1', label: 'false_alarm' });
    const r = (await core.labelFinding('t', 'a', { findingId: 'f1', label: 'correct' })) as any;
    expect(r.stats.labels).toBe(1); // changed, not duplicated
    expect(r.stats.overall.correct).toBe(1);
    expect(r.stats.mine).toEqual({ f1: 'correct' });
    const other = (await core.labelStats('t', 'b')) as any;
    expect(other.stats.mine).toEqual({});
    const actions = [...kvs.data.entries()]
      .filter(([k]) => k.startsWith('audit:'))
      .map(([, v]) => (v as any).action);
    expect(actions.filter((a) => a === 'finding_labeled')).toHaveLength(2);
  });
});
