/**
 * The science vocabulary is opt-in: the same engine, reading claims about
 * constants, theorem status and classification instead of team decisions.
 */
import { compareObjects, generateCandidates, verifyCandidate } from '../../src/core/contradiction';
import { normalizeAll, normalizeEvidence, resetPropositionIds } from '../../src/core/normalizer';
import { checkPlan } from '../../src/core/planCheck';
import type { EvidenceRecord } from '../../src/core/types';

const NOW = new Date('2026-12-08T12:00:00Z');

function ev(id: string, text: string): EvidenceRecord {
  return {
    id,
    tenantId: 't',
    sourceSystem: 'confluence',
    sourceObjectId: id,
    canonicalUrl: null,
    extractedText: text,
    sourceVersion: 'v1',
    observedAt: '2026-12-01T00:00:00Z',
    sourceUpdatedAt: '2026-12-01T00:00:00Z',
    contentDigest: `d-${id}`,
    accessContext: { userId: 'u', retrievedVia: 'confluence' },
    extractionMethod: 'api_field',
    verification: 'unverified',
    staleness: 'current',
  };
}

function candidates(a: string, b: string) {
  resetPropositionIds();
  const evidence = [ev('e1', a), ev('e2', b)];
  const props = normalizeAll(evidence, 'science');
  return { props, evidence, found: generateCandidates(props) };
}

const EXACT = 'The value of the Planck constant is exactly 6.62607015e-34 J s.';

describe('science vocabulary', () => {
  it('is opt-in: the team vocabulary reads nothing from a science sentence', () => {
    expect(normalizeEvidence(ev('e1', EXACT))).toHaveLength(0);
    const [p] = normalizeEvidence(ev('e1', EXACT), 'science');
    expect(p).toMatchObject({ subject: 'planck', predicate: 'value:value' });
    expect(p!.quantity).toBeDefined();
  });

  it('flags the CODATA 2014 Planck constant against the exact 2019 value', () => {
    const { found, props } = candidates('The value of the Planck constant is 6.626070040e-34 J s.', EXACT);
    expect(props).toHaveLength(2);
    expect(compareObjects(props[0]!, props[1]!)).toBe('different');
    expect(found).toHaveLength(1);
  });

  it('does not flag a four-figure value that agrees with the exact one', () => {
    const { found, props } = candidates('The value of the Planck constant is 6.626e-34 J s.', EXACT);
    expect(props).toHaveLength(2);
    expect(compareObjects(props[0]!, props[1]!)).toBe('same');
    expect(found).toHaveLength(0);
  });

  it('flags a planet against a dwarf planet', () => {
    const { found } = candidates('Pluto is a planet.', 'Pluto is a dwarf planet.');
    expect(found).toHaveLength(1);
  });

  it('flags an open theorem against a proved one', () => {
    const { found } = candidates(
      "Fermat's Last Theorem is open.",
      "Fermat's Last Theorem was proved by Andrew Wiles in 1995.",
    );
    expect(found).toHaveLength(1);
    expect(found[0]!.a.subject).toBe('fermat last');
  });

  it('counts a plan that agrees with the record as followed', () => {
    resetPropositionIds();
    const r = checkPlan({
      tenantId: 't',
      plan: ev('plan', 'The value of the Planck constant is 6.626e-34 J s.'),
      record: [ev('rec', EXACT)],
      now: NOW,
      vocabulary: 'science',
    });
    expect(r.conflicts).toHaveLength(0);
    expect(r.followed).toHaveLength(1);
    expect(r.verdict).toBe('CLEAR');
  });

  it('never verifies a hedged claim', () => {
    const { found, props, evidence } = candidates('I think Pluto is a planet.', 'Pluto is a dwarf planet.');
    expect(props[0]!.hedged).toBe(true);
    expect(found).toHaveLength(1);
    const byId = new Map(evidence.map((e) => [e.id, e]));
    const v = verifyCandidate(found[0]!.a, found[0]!.b, byId, NOW);
    expect(v.status).not.toBe('VERIFIED_CONTRADICTION');
  });
});
