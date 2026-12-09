/**
 * Detection hard cases (0.10.0): environment scope, hedged wording and
 * legitimate exceptions. Every rule here can only downgrade a verdict —
 * none of them may create a verified contradiction the engine did not
 * already prove.
 */
import { analyze } from '../../src/core/contradiction';
import { normalizeAll, normalizeEvidence, resetPropositionIds } from '../../src/core/normalizer';
import type { EvidenceRecord } from '../../src/core/types';

const NOW = new Date('2026-12-08T12:00:00Z');

function ev(id: string, text: string, sourceSystem: 'jira' | 'confluence' = 'jira'): EvidenceRecord {
  return {
    id,
    tenantId: 't',
    sourceSystem,
    sourceObjectId: id,
    canonicalUrl: null,
    extractedText: text,
    sourceVersion: 'v1',
    observedAt: '2026-12-01T00:00:00Z',
    sourceUpdatedAt: '2026-12-01T00:00:00Z',
    contentDigest: `d-${id}`,
    accessContext: { userId: 'u', retrievedVia: sourceSystem },
    extractionMethod: 'api_field',
    verification: 'unverified',
    staleness: 'current',
  };
}

function run(a: string, b: string) {
  resetPropositionIds();
  const evidence = [ev('e1', a, 'confluence'), ev('e2', b)];
  const propositions = normalizeAll(evidence);
  return analyze({ tenantId: 't', evidence, propositions, affectedWork: [], now: NOW });
}

describe('environment scope', () => {
  it('reads the environment a claim is scoped to', () => {
    const [p] = normalizeEvidence(
      ev('x', 'Production deployments require approval from the release manager.'),
    );
    expect(p!.environment).toBe('production');
    expect(p!.subject).toBe('production deployments');
    const [q] = normalizeEvidence(ev('y', 'In staging, deployments do not require approval.'));
    expect(q!.environment).toBe('staging');
    expect(q!.subject).toBe('deployments');
  });

  it('disjoint environments are not a conflict (staging vs production)', () => {
    const r = run(
      'In production, deployments require approval.',
      'In staging, deployments do not require approval.',
    );
    expect(r.findings).toHaveLength(0);
    expect(r.status).toBe('CONSISTENT');
  });

  it('the same environment named two ways still verifies', () => {
    const r = run(
      'Production deployments require approval.',
      'In production, deployments do not require approval.',
    );
    expect(r.status).toBe('VERIFIED_CONTRADICTION');
  });

  it('a scoped claim against an unscoped rule is only potential', () => {
    const r = run('Deployments require approval.', 'Staging deployments do not require approval.');
    expect(r.status).toBe('POTENTIAL_CONTRADICTION');
    expect(r.findings[0]!.explanation).toMatch(/scope|environment/);
  });

  it('"production release" subjects from the benchmark still verify', () => {
    const r = run(
      'Production release must be additionally approved by the controller.',
      'This production release does not require additional approval.',
    );
    expect(r.status).toBe('VERIFIED_CONTRADICTION');
  });
});

describe('hedged wording', () => {
  it('marks hedged claims and never verifies them', () => {
    const [p] = normalizeEvidence(ev('x', 'I think refunds over $500 do not require finance approval.'));
    expect(p!.hedged).toBe(true);
    const r = run(
      'Refunds over $500 require finance approval.',
      'I think refunds over $500 do not require finance approval.',
    );
    expect(r.status).toBe('POTENTIAL_CONTRADICTION');
    expect(r.findings[0]!.explanation).toMatch(/hedged/);
  });

  it('"may" is permission, not a hedge', () => {
    const [p] = normalizeEvidence(ev('x', 'Refunds over $500 require finance approval.'));
    expect(p!.hedged ?? false).toBe(false);
    const [q] = normalizeEvidence(
      ev('y', 'Only managers may approve refunds; refunds are not permitted otherwise.'),
    );
    expect(q?.hedged ?? false).toBe(false);
  });
});

describe('legitimate exceptions', () => {
  const POLICY = 'Refunds over $500 require finance approval.';

  it('reads grantor and expiry from exception language', () => {
    const [p] = normalizeEvidence(
      ev(
        'x',
        'Exception granted by @cfo: refunds over $500 do not require finance approval until 2027-01-31.',
      ),
    );
    expect(p!.exception).toEqual({ grantor: 'cfo', expiresAt: '2027-01-31' });
  });

  it('a granted, unexpired exception is honoured, not a contradiction', () => {
    const r = run(
      POLICY,
      'Exception granted by @cfo: refunds over $500 do not require finance approval until 2027-01-31.',
    );
    expect(r.status).toBe('CONSISTENT');
    expect(r.findings).toHaveLength(0);
    expect(r.exceptions).toHaveLength(1);
    expect(r.exceptions![0]).toMatchObject({ grantor: 'cfo', expiresAt: '2027-01-31', evidenceId: 'e2' });
  });

  it('an exception with no named grantor stays potential', () => {
    const r = run(POLICY, 'As an exception, refunds over $500 do not require finance approval.');
    expect(r.status).toBe('POTENTIAL_CONTRADICTION');
    expect(r.findings[0]!.explanation).toMatch(/grantor/);
  });

  it('an expired exception is potential again — never silently excused', () => {
    const r = run(
      POLICY,
      'Exception granted by @cfo: refunds over $500 do not require finance approval until 2026-06-30.',
    );
    expect(r.status).toBe('POTENTIAL_CONTRADICTION');
    expect(r.findings[0]!.explanation).toMatch(/expired/);
  });

  it('rules that mention exceptions are not exceptions', () => {
    for (const text of [
      'High-value transfers are prohibited without a signed exception.',
      'There are no exceptions: refunds over $500 require finance approval.',
      'Refunds over $500 require finance approval unless an exception is granted.',
    ]) {
      const props = normalizeEvidence(ev('x', text));
      expect(props.every((p) => !p.exception)).toBe(true);
    }
    const r = run(
      'High-value transfers are prohibited without a signed exception.',
      'This high-value transfer is permitted under the standing policy.',
    );
    expect(r.status).toBe('VERIFIED_CONTRADICTION');
  });
});
