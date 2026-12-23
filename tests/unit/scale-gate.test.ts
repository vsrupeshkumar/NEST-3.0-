/**
 * Scale gate (0.11.0). The analysis engine compares only propositions that
 * share a predicate, memoizes per-record text work and keeps finding ids in
 * a set. These are pure speed changes, so this gate checks two things:
 *
 *  1. Same output. Candidate generation equals the plain all-pairs scan, and
 *     analyze() on the large workloads produces byte-identical results to the
 *     engine before the change (SHA-256 of the JSON result, recorded from
 *     0.10.0). If you change engine output on purpose, re-record the digests
 *     and say why in the CHANGELOG.
 *
 *     Re-recorded on purpose for mixed/568 (5,694 → 5,194 findings) and
 *     mixed/1,136 (22,188 → 20,188): subjects that share only a generic head
 *     noun ("search service" / "refund policy service", "Q3 pricing change" /
 *     "data retention change") are no longer compatible. Every finding that
 *     went away was a POTENTIAL pairing of two different scenarios' subjects;
 *     no VERIFIED finding changed. mixed/284 and the thread digests are
 *     unchanged.
 *  2. Speed. A 2,000-comment thread took about 24 s before the change; the
 *     budget below fails CI if it regresses anywhere near that again.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { conditionsOverlap } from '../../src/core/conditions';
import { environmentsDisjoint, generateCandidates, subjectsCompatible } from '../../src/core/contradiction';
import { normalizeAll } from '../../src/core/normalizer';
import type { Proposition } from '../../src/core/types';
import { analyzeWorkload, mixedWorkload, threadWorkload, timeWorkload } from '../../benchmarks/scale-bench';

/** The pre-0.11.0 candidate scan: every pair, in (i, j) order. */
function allPairsReference(propositions: Proposition[]) {
  const OPPOSING: Record<string, Record<string, string>> = {
    requiresAdditionalApproval: { true: 'false', false: 'true' },
    approved: { true: 'false', false: 'true' },
    forbidden: { true: 'false', false: 'true' },
    releaseReady: { true: 'false', false: 'true' },
  };
  const out: Array<{ type: string; a: string; b: string }> = [];
  for (let i = 0; i < propositions.length; i++) {
    for (let j = i + 1; j < propositions.length; j++) {
      const a = propositions[i]!;
      const b = propositions[j]!;
      if (a.predicate !== b.predicate) continue;
      if (!subjectsCompatible(a.subject, b.subject)) continue;
      if (environmentsDisjoint(a, b)) continue;
      if (OPPOSING[a.predicate]?.[a.object] === b.object) {
        if (conditionsOverlap(a.condition, b.condition) === false) continue;
        out.push({
          type:
            a.predicate === 'releaseReady'
              ? 'release_readiness_discrepancy'
              : 'direct_semantic_contradiction',
          a: a.id,
          b: b.id,
        });
      } else if (a.predicate === 'owner' && a.object !== b.object) {
        out.push({ type: 'ownership_inconsistency', a: a.id, b: b.id });
      } else if (a.predicate.startsWith('value:') && a.object !== b.object) {
        out.push({ type: 'incompatible_requirements', a: a.id, b: b.id });
      }
    }
  }
  return out;
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

describe('scale gate — same answers', () => {
  it.each([
    ['mixed', 568],
    ['thread', 400],
  ] as const)('bucketed candidate generation equals the all-pairs scan (%s, %i records)', (w, n) => {
    const propositions = normalizeAll(w === 'thread' ? threadWorkload(n) : mixedWorkload(n));
    const fast = generateCandidates(propositions).map((c) => ({ type: c.type, a: c.a.id, b: c.b.id }));
    const reference = allPairsReference(propositions);
    expect(reference.length).toBeGreaterThan(100);
    expect(fast).toEqual(reference);
  });

  it.each([
    ['mixed', 284, 1916, '6af900ba50860a6ef2e2c1b4719d30ebfb5469317e0e467fe8717b5bc54e6cd5'],
    ['mixed', 568, 5194, '7e8e16fe6d6f549bc30ca996a65b5d4284cb6aa9a395bce33a0c73e62a3b99b2'],
    ['thread', 400, 1982, 'aea0f59f7faa44498d21ef8dc5410ba3c07ccb47a8eb86fe95216b990162afd4'],
  ] as const)(
    'analyze() output is byte-identical to the 0.10.0 engine (%s, %i records)',
    (w, n, findings, sha256) => {
      const { result } = analyzeWorkload(w === 'thread' ? threadWorkload(n) : mixedWorkload(n));
      expect(result.status).toBe('VERIFIED_CONTRADICTION');
      expect(result.findings).toHaveLength(findings);
      expect(new Set(result.findings.map((f) => f.findingId)).size).toBe(findings);
      expect(digest(result)).toBe(sha256);
    },
  );

  it('the mixed pool exercises every verification outcome, not only the happy path', () => {
    const { result } = analyzeWorkload(mixedWorkload(568));
    const statuses = new Set(result.findings.map((f) => f.status));
    expect(statuses).toEqual(new Set(['VERIFIED_CONTRADICTION', 'POTENTIAL_CONTRADICTION']));
    const types = new Set(result.findings.map((f) => f.type));
    expect(types.size).toBeGreaterThanOrEqual(4);
  });
});

describe('scale gate — speed', () => {
  // Generous for slow, instrumented CI runners; the pre-0.11.0 engine took
  // about 24 s (2,000-comment thread) and 4.7 s (1,136 mixed records) on the
  // machine that recorded benchmarks/SCALE_RESULTS.md.
  it('a 2,000-comment thread is analyzed in under 5 s', () => {
    const run = timeWorkload('thread', 2000, 1);
    expect(run.findings).toBe(49018);
    expect(run.analyzeMs).toBeLessThan(5000);
  }, 60_000);

  it('1,136 pooled benchmark records are analyzed in under 2.5 s', () => {
    const run = timeWorkload('mixed', 1136, 1);
    expect(run.findings).toBe(20188);
    expect(run.analyzeMs).toBeLessThan(2500);
  }, 60_000);
});
