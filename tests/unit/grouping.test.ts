/**
 * Conflict grouping (0.12.0): findings → disagreements. A view over the
 * engine's output: it never changes a finding, and every finding lands in
 * exactly one conflict.
 */
import { describe, expect, it } from 'vitest';
import {
  groupFindings,
  maxSeverity,
  questionFor,
  rankFindings,
  selectFindings,
} from '../../src/core/grouping';
import type { EvidenceRecord, Finding } from '../../src/core/types';
import { analyzeWorkload, mixedWorkload, threadWorkload } from '../../benchmarks/scale-bench';

function records(texts: string[]): EvidenceRecord[] {
  return texts.map((t, i) => ({
    id: `e${i}`,
    tenantId: 'scale',
    sourceSystem: 'jira',
    sourceObjectId: `e${i}`,
    canonicalUrl: null,
    extractedText: t,
    sourceVersion: 'v1',
    observedAt: '2026-11-01T00:00:00Z',
    sourceUpdatedAt: '2026-11-01T00:00:00Z',
    contentDigest: `d${i}`,
    accessContext: { userId: 'u', retrievedVia: 'jira' },
    extractionMethod: 'text_pattern',
    verification: 'unverified',
    staleness: 'current',
  }));
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

describe('groupFindings', () => {
  it('a 2,000-comment thread: 49,018 findings are 10 conflicts, every finding in exactly one', () => {
    const { propositions, result } = analyzeWorkload(threadWorkload(2000));
    const groups = groupFindings(deepFreeze(result.findings), propositions);
    expect(groups).toHaveLength(10);
    expect(groups.reduce((n, g) => n + g.findingCount, 0)).toBe(result.findings.length);
    for (const g of groups) {
      expect(g.status).toBe('VERIFIED_CONTRADICTION');
      expect(g.sides.map((s) => s.answer)).toEqual(['false', 'true']);
      expect(g.question).toMatch(/^Does ".+" need additional approval\?/);
      expect(g.sides[0]!.evidenceIds.length).toBeLessThanOrEqual(10);
    }
  });

  it('the pooled benchmark corpus: counts add up and representatives are real findings', () => {
    const { propositions, result } = analyzeWorkload(mixedWorkload(1136));
    const groups = groupFindings(result.findings, propositions);
    const ids = new Set(result.findings.map((f) => f.findingId));
    expect(groups.length).toBeLessThan(result.findings.length / 100);
    expect(groups.reduce((n, g) => n + g.findingCount, 0)).toBe(result.findings.length);
    expect(new Set(groups.map((g) => g.groupId)).size).toBe(groups.length);
    for (const g of groups) {
      expect(ids.has(g.representativeFindingId)).toBe(true);
      expect(g.sides.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('a restatement in other words joins the same conflict', () => {
    const { propositions, result } = analyzeWorkload(
      records([
        'Data exports require security approval.',
        'As agreed in standup, data exports require security approval.',
        'Data exports do not require security approval.',
      ]),
    );
    const groups = groupFindings(result.findings, propositions);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.findingCount).toBe(2);
    expect(groups[0]!.sides.map((s) => [s.answer, s.evidenceCount])).toEqual([
      ['false', 1],
      ['true', 2],
    ]);
  });

  it('different thresholds are different questions', () => {
    const { propositions, result } = analyzeWorkload(
      records([
        'Refunds over $500 require approval.',
        'Refunds over $500 do not require approval.',
        'Refunds over $1000 require approval.',
        'Refunds over $1000 do not require approval.',
      ]),
    );
    const questions = groupFindings(result.findings, propositions).map((g) => g.question);
    expect(questions).toContain('Does "refunds" need additional approval? (when amount > 500)');
    expect(questions).toContain('Does "refunds" need additional approval? (when amount > 1000)');
  });

  it('three owners named for one component are one conflict with three answers', () => {
    const { propositions, result } = analyzeWorkload(
      records([
        'Payments service is owned by the Core team.',
        'Payments service is owned by the Risk team.',
        'Payments service is owned by the Ledger team.',
      ]),
    );
    expect(result.findings).toHaveLength(3);
    const groups = groupFindings(result.findings, propositions);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.question).toBe('Who owns "payments service"?');
    expect(groups[0]!.sides.map((s) => s.answer)).toEqual(['core team', 'ledger team', 'risk team']);
  });

  it('without propositions it still groups every finding, by statement text', () => {
    const { result } = analyzeWorkload(threadWorkload(120));
    const groups = groupFindings(result.findings);
    expect(groups.reduce((n, g) => n + g.findingCount, 0)).toBe(result.findings.length);
    expect(groups).toHaveLength(10);
  });
});

describe('selectFindings', () => {
  const finding = (id: string, severity: Finding['severity'], statement: string): Finding => ({
    findingId: id,
    tenantId: 't',
    type: 'direct_semantic_contradiction',
    status: 'VERIFIED_CONTRADICTION',
    explanation: '',
    supportingEvidenceIds: [`${id}-a`, `${id}-b`],
    competingClaims: [
      { statement, evidenceId: `${id}-a` },
      { statement: `not ${statement}`, evidenceId: `${id}-b` },
    ],
    confidence: 0.9,
    severity,
    detectedAt: '2026-12-01T00:00:00Z',
    affectedWork: [],
    provenance: [],
  });

  it('a heavily restated conflict cannot crowd another one out of the stored set', () => {
    const loud = Array.from({ length: 600 }, (_, i) =>
      finding(`loud${i}`, 'CRITICAL', 'exports need approval'),
    );
    const quiet = [
      finding('quiet0', 'LOW', 'keys rotate monthly'),
      finding('quiet1', 'LOW', 'keys rotate monthly'),
    ];
    const all = [...loud, ...quiet];
    const groups = groupFindings(all);
    expect(groups).toHaveLength(2);

    // Ranking alone keeps 500 "loud" findings and drops the other conflict.
    expect(
      rankFindings(all)
        .slice(0, 500)
        .some((f) => f.findingId.startsWith('quiet')),
    ).toBe(false);

    const kept = selectFindings(all, groups, 500);
    expect(kept).toHaveLength(500);
    expect(kept.some((f) => f.findingId.startsWith('quiet'))).toBe(true);
    expect(kept[0]!.severity).toBe('CRITICAL');
  });

  it('returns everything when under the cap', () => {
    const all = [finding('a', 'HIGH', 'x'), finding('b', 'LOW', 'y')];
    expect(selectFindings(all, groupFindings(all), 500)).toBe(all);
  });
});

describe('helpers', () => {
  it('maxSeverity ranks severities instead of comparing them as text', () => {
    expect(maxSeverity([{ severity: 'MEDIUM' }, { severity: 'HIGH' }, { severity: 'LOW' }])).toBe('HIGH');
    expect(maxSeverity([{ severity: 'LOW' }, { severity: 'CRITICAL' }])).toBe('CRITICAL');
    expect(maxSeverity([])).toBe('LOW');
  });

  it('questions read as plain questions', () => {
    expect(questionFor('approved', 'the launch')).toBe('Is "the launch" approved?');
    expect(questionFor('forbidden', 'PII export')).toBe('Is "PII export" forbidden?');
    expect(questionFor('releaseReady', 'v2')).toBe('Is "v2" ready to release?');
    expect(questionFor('value:retention-period', 'logs')).toBe('What is the retention period for "logs"?');
    expect(questionFor('blockedBy', 'v2')).toBe('blockedBy of "v2"?');
  });
});
