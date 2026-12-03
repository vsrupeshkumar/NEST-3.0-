/** Finding ids must not collide across issues (they did: a process counter restarted per runtime). */
import { analyze, findingIdFor, resetFindingIds } from '../../src/core/contradiction';
import { normalizeAll } from '../../src/core/normalizer';
import type { EvidenceRecord } from '../../src/core/types';

function ev(id: string, obj: string, text: string): EvidenceRecord {
  return {
    id,
    tenantId: 't',
    sourceSystem: 'jira',
    sourceObjectId: obj,
    canonicalUrl: null,
    extractedText: text,
    sourceVersion: '1',
    observedAt: '2026-12-01T00:00:00Z',
    sourceUpdatedAt: '2026-12-01T00:00:00Z',
    contentDigest: id,
    accessContext: { userId: 'u', retrievedVia: 'jira' },
    extractionMethod: 'api_field',
    verification: 'unverified',
    staleness: 'current',
  };
}

function run(key: string) {
  resetFindingIds();
  const evidence = [
    ev(`ev_${key}`, key, 'High-value transfers require approval from the controller.'),
    ev(`ev_${key}-c0`, `${key}:comment:0`, 'This high-value transfer does not require approval.'),
  ];
  return analyze({
    tenantId: 't',
    evidence,
    propositions: normalizeAll(evidence),
    affectedWork: [{ type: 'jira_issue', key }],
  });
}

describe('finding ids', () => {
  it('differ across issues and are stable across re-analysis', () => {
    const a = run('PAY-1').findings.map((f) => f.findingId);
    const b = run('PAY-2').findings.map((f) => f.findingId);
    expect(a.length).toBeGreaterThan(0);
    expect(a.filter((id) => b.includes(id))).toEqual([]);
    expect(run('PAY-1').findings.map((f) => f.findingId)).toEqual(a);
    expect(a[0]).toMatch(/^finding_[a-z0-9]{14}$/);
  });

  it('depend on tenant and type', () => {
    const base = {
      tenantId: 't',
      affectedKeys: ['X-1'],
      type: 'direct_semantic_contradiction',
      evidenceIds: ['a', 'b'],
    };
    expect(findingIdFor(base)).toBe(findingIdFor({ ...base, evidenceIds: ['b', 'a'] }));
    expect(findingIdFor(base)).not.toBe(findingIdFor({ ...base, tenantId: 'u' }));
    expect(findingIdFor(base)).not.toBe(findingIdFor({ ...base, type: 'ownership_inconsistency' }));
  });
});
