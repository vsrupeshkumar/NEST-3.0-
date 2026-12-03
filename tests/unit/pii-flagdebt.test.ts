import { aadhaarValid, ibanValid, luhnValid, pseudonym, redactPii } from '../../src/security/pii';
import { scanFlagDebt } from '../../src/core/flagDebt';
import { analyze } from '../../src/core/contradiction';
import { normalizeAll } from '../../src/core/normalizer';
import type { Experiment } from '../../src/core/experiments';
import type { EvidenceRecord } from '../../src/core/types';

/** Append a Verhoeff check digit, to build valid Aadhaar-shaped test numbers. */
function withVerhoeff(base: string): string {
  for (let d = 0; d <= 9; d++) if (aadhaarValid(base + d)) return base + d;
  throw new Error('no check digit');
}

describe('PII redaction', () => {
  it('validates checksums', () => {
    expect(luhnValid('4111111111111111')).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
    expect(ibanValid('GB82 WEST 1234 5698 7654 32')).toBe(true);
    expect(ibanValid('GB82 WEST 1234 5698 7654 33')).toBe(false);
    const a = withVerhoeff('23456789012');
    expect(aadhaarValid(a)).toBe(true);
    expect(aadhaarValid(a.slice(0, 11) + ((Number(a[11]) + 1) % 10))).toBe(false);
  });

  it('redacts every kind and keeps the rest of the sentence', () => {
    const aadhaar = withVerhoeff('23456789012');
    const text = [
      'Mail ana.r@example.com or call +91 98765 43210.',
      'Card 4111 1111 1111 1111, IBAN GB82 WEST 1234 5698 7654 32.',
      `Aadhaar ${aadhaar.slice(0, 4)} ${aadhaar.slice(4, 8)} ${aadhaar.slice(8)}, PAN ABCPE1234F.`,
      'Token ghp_' + 'a'.repeat(36) + ' leaked.',
    ].join(' ');
    const r = redactPii(text, 't1');
    for (const raw of [
      'ana.r@example.com',
      '98765',
      '4111',
      'GB82',
      aadhaar.slice(0, 4),
      'ABCPE1234F',
      'ghp_',
    ])
      expect(r.text).not.toContain(raw);
    expect(r.counts).toEqual({ email: 1, phone: 1, card: 1, iban: 1, aadhaar: 1, pan: 1, secret: 1 });
    expect(r.text).toMatch(/^Mail \[email:[0-9a-f]{6}\] or call \[phone:[0-9a-f]{6}\]\./);
  });

  it('leaves ticket keys, amounts, dates, versions and invalid numbers alone', () => {
    const text =
      'PAY-142 needs approval above $10,000 by 2026-12-03 in v2.10.1.0; order 1234567890123 and ref 4111111111111112.';
    const r = redactPii(text, 't1');
    expect(r.text).toBe(text);
    expect(r.hits).toHaveLength(0);
  });

  it('pseudonyms preserve equality within a tenant and differ across tenants', () => {
    expect(pseudonym('t1', 'email', 'a@x.io')).toBe(pseudonym('t1', 'email', 'a@x.io'));
    expect(pseudonym('t1', 'email', 'a@x.io')).not.toBe(pseudonym('t1', 'email', 'b@x.io'));
    expect(pseudonym('t1', 'email', 'a@x.io')).not.toBe(pseudonym('t2', 'email', 'a@x.io'));
    expect(redactPii('A@X.io', 't1').text).toBe(redactPii('a@x.io', 't1').text);
  });

  it('a contradiction between two named owners survives redaction', () => {
    const ev = (id: string, text: string): EvidenceRecord => ({
      id,
      tenantId: 't1',
      sourceSystem: 'jira',
      sourceObjectId: id,
      canonicalUrl: null,
      extractedText: redactPii(text, 't1').text,
      sourceVersion: 'v',
      observedAt: '2026-11-01T00:00:00Z',
      sourceUpdatedAt: '2026-11-01T00:00:00Z',
      contentDigest: id,
      accessContext: { userId: 'u', retrievedVia: 'jira' },
      extractionMethod: 'api_field',
      verification: 'unverified',
      staleness: 'current',
    });
    const evidence = [
      ev('a', 'The payments service is owned by ana@example.com.'),
      ev('b', 'The payments service is owned by bo@example.com.'),
    ];
    const r = analyze({ tenantId: 't1', evidence, propositions: normalizeAll(evidence), affectedWork: [] });
    expect(r.status).toBe('VERIFIED_CONTRADICTION');
    expect(JSON.stringify(r)).not.toContain('@example.com');
    const same = [
      ev('c', 'The payments service is owned by ana@example.com.'),
      ev('d', 'The payments service is owned by ana@example.com.'),
    ];
    expect(
      analyze({ tenantId: 't1', evidence: same, propositions: normalizeAll(same), affectedWork: [] }).status,
    ).toBe('CONSISTENT');
  });
});

function exp(
  id: string,
  state: Experiment['state'],
  extra: Partial<Experiment> = {},
  flagKey = id,
): Experiment {
  return {
    id,
    tenantId: 't',
    contract: {
      flagKey,
      subject: 's',
      hypothesis: 'h',
      primaryMetric: 'm',
      variants: [
        { key: 'A', description: 'a', allocation: 0.5 },
        { key: 'B', description: 'b', allocation: 0.5 },
      ],
      guardrails: [],
      alpha: 0.05,
      power: 0.8,
      baselineRate: 0.1,
      relativeMde: 0.1,
    },
    contractDigest: 'd',
    fixedSamplePerArm: 15000,
    plannedSamplePerArm: 28000,
    tau2: 1,
    linkedIssueKey: null,
    author: 'x',
    createdAt: '2026-10-01T00:00:00Z',
    state,
    launchBinding: null,
    launchedAt: null,
    stoppedAt: null,
    decision: null,
    ...extra,
  };
}

describe('feature-flag debt', () => {
  const now = new Date('2026-12-01T00:00:00Z');
  const decision = {
    winner: 'B',
    decidedBy: 'r',
    decidedAt: '2026-11-01T00:00:00Z',
    statement: 's',
    readoutDigest: 'x',
  };

  it('finds each kind of debt and nothing on healthy experiments', () => {
    const r = scanFlagDebt(
      [
        exp('decided-open', 'DECIDED', {
          decision,
          flag: { provider: 'flagsmith', planDigest: 'p', applied: false, appliedAt: null, detail: '' },
        }),
        exp('decided-done', 'DECIDED', {
          decision,
          flag: {
            provider: 'flagsmith',
            planDigest: 'p',
            applied: true,
            appliedAt: '2026-11-02T00:00:00Z',
            detail: '',
          },
        }),
        exp('stopped', 'STOPPED', { stoppedAt: '2026-11-10T00:00:00Z' }),
        exp('pending', 'PENDING_LAUNCH_APPROVAL'),
        exp('overrun', 'RUNNING'),
        exp('fresh-run', 'RUNNING'),
        exp('c1', 'RUNNING', {}, 'shared'),
        exp('c2', 'STOPPED', { stoppedAt: '2026-11-29T00:00:00Z' }, 'shared'),
      ],
      now,
      { overrun: 50000, 'fresh-run': 9000 },
    );
    const kinds = Object.fromEntries(r.items.map((i) => [`${i.kind}:${i.experimentId}`, i]));
    expect(kinds['decided_not_applied:decided-open']?.daysOwed).toBe(16);
    expect(kinds['stopped_undecided:stopped']?.daysOwed).toBe(7);
    expect(kinds['launch_approval_stale:pending']?.daysOwed).toBe(47);
    expect(kinds['running_past_plan:overrun']).toBeDefined();
    expect(kinds['flag_key_collision:c1']).toBeDefined();
    expect(kinds['flag_key_collision:c2']).toBeDefined();
    expect(r.items.some((i) => i.experimentId === 'decided-done' || i.experimentId === 'fresh-run')).toBe(
      false,
    );
    // c2 stopped 2 days ago: within grace, so only the collision, not stopped_undecided.
    expect(kinds['stopped_undecided:c2']).toBeUndefined();
    expect(r.items[0]!.severity).toBe('HIGH');
    expect(r.summary.flag_key_collision).toBe(2);
  });

  it('respects the grace period', () => {
    const r = scanFlagDebt([exp('s', 'STOPPED', { stoppedAt: '2026-11-25T00:00:00Z' })], now);
    expect(r.items).toHaveLength(0);
  });
});
