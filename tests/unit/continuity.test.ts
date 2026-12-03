import {
  buildRadar,
  CONTINUITY_PURPOSE,
  eventsFromRecords,
  simulateHandover,
  subjectKey,
  truckFactor,
  type AuthoredRecord,
} from '../../src/core/continuity';
import { normalizeEvidence } from '../../src/core/normalizer';
import type { EvidenceRecord } from '../../src/core/types';

const NOW = new Date('2026-12-03T00:00:00Z');

function rec(
  id: string,
  objectId: string,
  text: string,
  author: string | null,
  at = '2026-11-20T00:00:00Z',
  source: 'jira' | 'confluence' = 'jira',
): AuthoredRecord {
  const evidence: EvidenceRecord = {
    id,
    tenantId: 't1',
    sourceSystem: source,
    sourceObjectId: objectId,
    canonicalUrl: null,
    extractedText: text,
    sourceVersion: '1',
    observedAt: at,
    sourceUpdatedAt: at,
    contentDigest: id,
    accessContext: { userId: 'viewer', retrievedVia: source },
    extractionMethod: 'api_field',
    verification: 'unverified',
    staleness: 'current',
  };
  return { evidence, author };
}

/**
 * A small org:
 *  - refunds: only Dana stated the rule (in the description); Pat comments
 *    a lot but never states anything → single holder, documented.
 *  - payments service owner: Lee and Kim both state it → healthy.
 *  - vendor payments: Dana states it in a comment only → single holder, undocumented.
 */
const RECORDS: AuthoredRecord[] = [
  rec('e1', 'PAY-1', 'Refunds above $500 require finance approval.', 'Dana'),
  rec('e2', 'PAY-1:comment:0', 'Any update on this?', 'Pat'),
  rec('e3', 'PAY-1:comment:1', 'Bumping this again.', 'Pat'),
  rec('e4', 'PAY-1:comment:2', 'Ping, any news?', 'Pat'),
  rec('e5', 'OPS-1', 'The payments service is owned by the Core team.', 'Lee'),
  rec('e6', 'OPS-1:comment:0', 'Confirmed: the payments service is owned by the Core team.', 'Kim'),
  rec('e7', 'PAY-2:comment:0', 'Vendor payments require a second approval from procurement.', 'Dana'),
  rec('e8', 'PAY-2:comment:1', 'Thanks!', 'Pat'),
];

describe('continuity', () => {
  const events = eventsFromRecords(RECORDS, normalizeEvidence);
  const radar = buildRadar(events, NOW);

  it('canonicalizes subjects', () => {
    expect(subjectKey('The Payments services')).toBe(subjectKey('payments service'));
  });

  it('counts knowledge, not activity: the frequent commenter is never a knower', () => {
    for (const s of radar.subjects) expect(s.knowers.map((k) => k.person)).not.toContain('Pat');
    const refunds = radar.subjects.find((s) => s.subject.includes('refund'))!;
    expect(refunds.contributors.find((c) => c.person === 'Pat')!.activity).toBe(3);
    expect(refunds.busFactor).toBe(1);
  });

  it('classifies risk by bus factor and documentation', () => {
    const risk = Object.fromEntries(radar.subjects.map((s) => [s.subject, s.risk]));
    expect(risk[subjectKey('refunds')]).toBe('watch'); // single holder but stated in the description
    expect(risk[subjectKey('vendor payments')]).toBe('critical'); // single holder, only a comment
    expect(risk[subjectKey('payments service')]).toBe('healthy');
    expect(radar.summary.undocumentedSingleHolder).toBe(1);
    expect(radar.purpose).toBe(CONTINUITY_PURPOSE);
  });

  it('simulates a handover: what is orphaned and what to do', () => {
    const plan = simulateHandover(radar, 'Dana');
    expect(plan.affected).toHaveLength(2);
    expect(plan.orphanedCount).toBe(2);
    // The undocumented subject sorts first.
    expect(plan.affected[0]!.documented).toBe(false);
    expect(plan.affected[0]!.action).toMatch(/Write a decision page/);
    expect(plan.readiness).toBeCloseTo(0.5, 5);
    const lee = simulateHandover(radar, 'Lee');
    expect(lee.orphanedCount).toBe(0);
    expect(lee.readiness).toBe(1);
  });

  it('decays old knowledge below the knower threshold', () => {
    const old = buildRadar(
      eventsFromRecords(
        [
          rec(
            'o1',
            'X-1:comment:0',
            'Vendor payments require a second approval.',
            'Old',
            '2023-01-01T00:00:00Z',
          ),
        ],
        normalizeEvidence,
      ),
      NOW,
    );
    expect(old.subjects[0]!.busFactor).toBe(0);
    expect(old.subjects[0]!.risk).toBe('orphaned');
  });

  it('an unattributed decision documents a subject but credits nobody; an unattributed comment is ignored', () => {
    const anon = eventsFromRecords(
      [
        rec('a1', 'X-2', 'Refunds require finance approval.', null),
        rec('a2', 'X-2:comment:0', 'Refunds require finance approval.', null),
      ],
      normalizeEvidence,
    );
    expect(anon).toHaveLength(1);
    const r = buildRadar(anon, NOW);
    expect(r.subjects[0]!.documented).toBe(true);
    expect(r.subjects[0]!.contributors).toEqual([]);
    expect(r.subjects[0]!.risk).toBe('orphaned');
  });

  it('greedy truck factor matches a hand-computed case', () => {
    const tf = truckFactor([
      { subject: 'a', knowers: [{ person: 'x' }] },
      { subject: 'b', knowers: [{ person: 'x' }] },
      { subject: 'c', knowers: [{ person: 'y' }, { person: 'x' }] },
      { subject: 'd', knowers: [{ person: 'z' }] },
    ]);
    // Remove x: a, b orphaned (2/4 = 0.5, not > 0.5). Remove y (or z by name order): 3/4 > 0.5.
    expect(tf.value).toBe(2);
    expect(tf.removed[0]).toBe('x');
    expect(truckFactor([])).toEqual({ value: 0, removed: [] });
  });
});
