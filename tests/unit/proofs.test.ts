/**
 * Proof-carrying verdicts, minimal consistency repair, decision survival.
 */
import { analyze } from '../../src/core/contradiction';
import { normalizeAll } from '../../src/core/normalizer';
import { certifyFindings, verifyCertificate, type VerdictCertificate } from '../../src/core/certificate';
import { planRepair, solveCover } from '../../src/core/repair';
import { kaplanMeier, logRank, survivalObservations, survivalReport } from '../../src/core/survival';
import type { KnowledgeEvent } from '../../src/core/continuity';
import type { EvidenceRecord, Finding } from '../../src/core/types';

function ev(
  id: string,
  text: string,
  objectId = id,
  source: EvidenceRecord['sourceSystem'] = 'jira',
): EvidenceRecord {
  return {
    id,
    tenantId: 't',
    sourceSystem: source,
    sourceObjectId: objectId,
    canonicalUrl: null,
    extractedText: text,
    sourceVersion: 'v1',
    observedAt: '2026-10-01T00:00:00Z',
    sourceUpdatedAt: '2026-10-01T00:00:00Z',
    contentDigest: `d-${id}`,
    accessContext: { userId: 'u', retrievedVia: source },
    extractionMethod: 'text_pattern',
    verification: 'unverified',
    staleness: 'current',
  };
}

async function certified(evidence: EvidenceRecord[]) {
  const propositions = normalizeAll(evidence);
  const r = analyze({
    tenantId: 't',
    evidence,
    propositions,
    affectedWork: [{ type: 'jira_issue', key: 'PAY-1' }],
  });
  return { result: r, certs: await certifyFindings(r.findings, propositions, evidence) };
}

const PAIR = [
  ev('e1', 'Context. High-value transfers require additional approval. More text.', 'PAY-1', 'confluence'),
  ev('e2', 'High-value transfers do not require additional approval.', 'PAY-1:comment:0'),
];

describe('proof-carrying verdicts', () => {
  it('certifies a verified contradiction and the independent verifier accepts it', async () => {
    const { result, certs } = await certified(PAIR);
    expect(result.status).toBe('VERIFIED_CONTRADICTION');
    expect(certs).toHaveLength(1);
    const c = certs[0]!;
    expect(c.rule).toBe('opposing_polarity');
    expect(c.engineGates.length).toBeGreaterThan(0);
    const v = await verifyCertificate(c, { e1: PAIR[0]!.extractedText, e2: PAIR[1]!.extractedText });
    expect(v.valid).toBe(true);
    expect(v.sourcesChecked).toBe(2);
  });

  it('survives a JSON round trip (offline audit)', async () => {
    const { certs } = await certified(PAIR);
    expect((await verifyCertificate(JSON.parse(JSON.stringify(certs[0])))).valid).toBe(true);
  });

  const tamper: Array<[string, (c: VerdictCertificate) => void, string]> = [
    [
      'edited quote',
      (c) => (c.sides[1].statement = 'High-value transfers require additional approval.'),
      'seal',
    ],
    ['flipped claim', (c) => (c.sides[1].claim.object = 'true'), 'seal'],
    ['wrong rule', (c) => (c.rule = 'distinct_owner'), 'seal'],
  ];
  it.each(tamper)('rejects a tampered certificate: %s', async (_n, mutate, failing) => {
    const { certs } = await certified(PAIR);
    const c = structuredClone(certs[0]!);
    mutate(c);
    const v = await verifyCertificate(c);
    expect(v.valid).toBe(false);
    expect(v.checks.find((x) => x.check === failing)?.passed).toBe(false);
  });

  it('a re-sealed forgery still fails: the quote does not state the claimed fact', async () => {
    const { certs } = await certified(PAIR);
    const c = structuredClone(certs[0]!);
    c.sides[1].claim.object = 'true'; // claim now says the same thing as side 1
    const body: Partial<VerdictCertificate> = { ...c };
    delete body.certificateDigest;
    const { digestPayload } = await import('../../src/core/digest');
    c.certificateDigest = await digestPayload(body);
    const v = await verifyCertificate(c);
    expect(v.checks.find((x) => x.check === 'seal')?.passed).toBe(true);
    expect(v.checks.find((x) => x.check === 'reread_2')?.passed).toBe(false);
    expect(v.checks.find((x) => x.check === 'incompatibility_rule')?.passed).toBe(false);
    expect(v.valid).toBe(false);
  });

  it('rejects a swapped source text', async () => {
    const { certs } = await certified(PAIR);
    const v = await verifyCertificate(certs[0], { e1: 'Some other page entirely.' });
    expect(v.valid).toBe(false);
  });

  it('rejects garbage', async () => {
    expect((await verifyCertificate({ kind: 'x' })).valid).toBe(false);
    expect((await verifyCertificate(null)).valid).toBe(false);
  });

  it('certifies nothing for consistent evidence', async () => {
    const { certs } = await certified([
      ev('a', 'Refunds require additional approval.'),
      ev('b', 'Refunds require additional approval.'),
    ]);
    expect(certs).toHaveLength(0);
  });
});

function finding(id: string, a: [string, string, string], b: [string, string, string]): Finding {
  return {
    findingId: id,
    tenantId: 't',
    type: 'direct_semantic_contradiction',
    status: 'VERIFIED_CONTRADICTION',
    explanation: '',
    supportingEvidenceIds: [a[0], b[0]],
    competingClaims: [
      { statement: a[1], evidenceId: a[0] },
      { statement: b[1], evidenceId: b[0] },
    ],
    confidence: 1,
    severity: 'HIGH',
    detectedAt: '2026-12-01T00:00:00Z',
    affectedWork: [],
    provenance: [
      {
        evidenceId: a[0],
        sourceSystem: a[2] === 'page' ? 'confluence' : 'jira',
        sourceObjectId: a[2] === 'comment' ? `X-1:comment:${a[0]}` : 'X-1',
      },
      {
        evidenceId: b[0],
        sourceSystem: b[2] === 'page' ? 'confluence' : 'jira',
        sourceObjectId: b[2] === 'comment' ? `X-1:comment:${b[0]}` : 'X-1',
      },
    ],
  };
}

/** Exhaustive minimum weighted vertex cover, for checking the solver. */
function bruteForce(w: number[], edges: Array<[number, number]>): number {
  let best = Infinity;
  for (let m = 0; m < 1 << w.length; m++) {
    if (!edges.every(([u, v]) => m & (1 << u) || m & (1 << v))) continue;
    best = Math.min(
      best,
      w.reduce((t, x, i) => (m & (1 << i) ? t + x : t), 0),
    );
  }
  return best;
}

describe('minimal consistency repair', () => {
  it('prices statements: three comments tie with one page, four comments lose to it', () => {
    const page: [string, string, string] = ['p', 'Rule P.', 'page'];
    const fs = ['c1', 'c2', 'c3'].map((c, i) => finding(`f${i}`, page, [c, `Comment ${c}.`, 'comment']));
    const plan = planRepair(fs);
    expect(plan.optimal).toBe(true);
    expect(plan.cost).toBe(3); // page costs 3, three comments cost 3: tie broken by search, cost exact
    expect(plan.edges).toBe(3);
    const four = [...fs, finding('f3', page, ['c4', 'Comment c4.', 'comment'])];
    const p4 = planRepair(four);
    expect(p4.cost).toBe(3);
    expect(p4.fix.map((n) => n.evidenceId)).toEqual(['p']);
    expect(p4.fix[0]!.resolves).toHaveLength(4);
    expect(p4.naiveCost).toBe(4);
  });

  it('matches brute force on 300 random graphs', () => {
    let seed = 7;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let k = 0; k < 300; k++) {
      const n = 2 + Math.floor(rand() * 11);
      const w = Array.from({ length: n }, () => 1 + Math.floor(rand() * 5));
      const edges: Array<[number, number]> = [];
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (rand() < 0.3) edges.push([i, j]);
      const r = solveCover(w, edges);
      expect(r.optimal).toBe(true);
      expect(r.cost).toBe(bruteForce(w, edges));
      for (const [u, v] of edges) expect(r.cover.includes(u) || r.cover.includes(v)).toBe(true);
    }
  });

  it('reports a proven bound instead of pretending when the budget runs out', () => {
    const n = 40;
    const w = Array.from({ length: n }, (_, i) => 1 + (i % 3));
    const edges: Array<[number, number]> = [];
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) if ((i * 7 + j * 13) % 5 < 2) edges.push([i, j]);
    const r = solveCover(w, edges, 50);
    expect(r.optimal).toBe(false);
    expect(r.lowerBound).toBeLessThanOrEqual(r.cost);
    for (const [u, v] of edges) expect(r.cover.includes(u) || r.cover.includes(v)).toBe(true);
  });

  it('ignores potential (unverified) findings', () => {
    const f = finding('f', ['a', 'A.', 'comment'], ['b', 'B.', 'comment']);
    expect(planRepair([{ ...f, status: 'POTENTIAL_CONTRADICTION' }]).edges).toBe(0);
  });
});

describe('decision survival', () => {
  it('Kaplan–Meier matches a hand-computed curve', () => {
    // times 1,2,2(c),3,4(c): S(1)=4/5, S(3)=4/5*1/2... at t=2 one event, one censored.
    const km = kaplanMeier([
      { time: 1, event: true },
      { time: 2, event: true },
      { time: 2, event: false },
      { time: 3, event: true },
      { time: 4, event: false },
    ]);
    const s = Object.fromEntries(km.steps.map((x) => [x.time, x.survival]));
    expect(s[1]).toBeCloseTo(0.8);
    expect(s[2]).toBeCloseTo(0.6);
    expect(s[3]).toBeCloseTo(0.3);
    expect(km.median).toBe(3);
    for (const st of km.steps) {
      expect(st.lower).toBeLessThanOrEqual(st.survival);
      expect(st.upper).toBeGreaterThanOrEqual(st.survival);
    }
  });

  it('median is null when fewer than half are contradicted', () => {
    expect(
      kaplanMeier([
        { time: 5, event: true },
        { time: 9, event: false },
        { time: 9, event: false },
      ]).median,
    ).toBeNull();
  });

  it('log-rank separates clearly different groups and not identical ones', () => {
    const fast = Array.from({ length: 20 }, (_, i) => ({ time: 1 + i * 0.1, event: true }));
    const slow = Array.from({ length: 20 }, (_, i) => ({ time: 30 + i, event: i % 2 === 0 }));
    expect(logRank(fast, slow).p).toBeLessThan(0.001);
    expect(logRank(fast, fast).p).toBeGreaterThan(0.99);
  });

  it('measures time from statement to when the contradiction became detectable', () => {
    const k = (e: string, at: string, obj: string): KnowledgeEvent => ({
      person: 'p',
      subject: 'refund',
      kind: 'decision',
      sourceSystem: 'jira',
      sourceObjectId: obj,
      evidenceId: e,
      at,
    });
    const knowledge = [
      k('a', '2026-11-01T00:00:00Z', 'X-1'),
      k('b', '2026-11-11T00:00:00Z', 'X-1:comment:0'),
      k('c', '2026-11-20T00:00:00Z', 'X-2'),
    ];
    const f = finding('f', ['a', 'A.', 'issue'], ['b', 'B.', 'comment']);
    const drift: string[] = [];
    const obs = survivalObservations(knowledge, [f], new Date('2026-12-01T00:00:00Z'), drift);
    const by = Object.fromEntries(obs.map((o) => [o.evidenceId, o]));
    expect(by.a).toMatchObject({ time: 10, event: true, group: 'documented' });
    // b contradicted a when written: it is the drift, not a followed decision.
    expect(by.b).toBeUndefined();
    expect(drift).toEqual(['b']);
    expect(by.c).toMatchObject({ time: 11, event: false });
    const rep = survivalReport(obs, drift.length);
    expect(rep.overall.n).toBe(2);
    expect(rep.driftStatements).toBe(1);
    expect(rep.bySubject[0]).toMatchObject({
      subject: 'refund',
      contradicted: 1,
      firstContradictionDays: 10,
    });
    expect(rep.caveat).toMatch(/Only 2/);
  });
});
