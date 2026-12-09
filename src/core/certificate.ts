/**
 * Proof-carrying verdicts.
 *
 * Every VERIFIED contradiction gets a certificate: the two exact statements,
 * their digests, the normalized claim each one makes, the rule that makes
 * them incompatible, and the gates the engine passed. The certificate is
 * sealed with a digest over its body.
 *
 * `verifyCertificate` re-derives the verdict from the certificate ALONE. It
 * does not call the detector (`generateCandidates` / `verifyCandidate`): it
 * re-reads each statement with the normalizer, applies its own copy of the
 * incompatibility rules, and checks every digest. An auditor can run it
 * offline on an exported certificate; tampering with any statement, claim,
 * rule or digest makes it fail with the exact check that broke.
 *
 * What it does not prove: that the source still says this today, or that the
 * normalizer read the sentence the way a human would. Supplying the source
 * texts proves the statements were quoted from those exact documents.
 */
import type { EvidenceRecord, Finding, Proposition } from './types';
import { normalizeEvidence, UNSPECIFIED_SUBJECT } from './normalizer';
import { conditionsOverlap } from './conditions';
import { digestPayload, sha256Hex } from './digest';
import { newVerificationMemo, verifyCandidate } from './contradiction';

export const CERTIFICATE_KIND = 'contextcourt.verdict-certificate';
export const CERTIFICATE_VERSION = 1;

export type CertificateRule = 'opposing_polarity' | 'distinct_owner' | 'distinct_value';

export interface CertifiedClaim {
  subject: string;
  predicate: string;
  object: string;
  condition: string | null;
}

export interface CertificateSide {
  evidenceId: string;
  sourceSystem: string;
  sourceObjectId: string;
  /** The exact sentence the claim was read from. */
  statement: string;
  statementDigest: string;
  /** sha256 of the full source text the statement was quoted from. */
  sourceDigest: string | null;
  claim: CertifiedClaim;
}

export interface CertificateBody {
  kind: typeof CERTIFICATE_KIND;
  version: typeof CERTIFICATE_VERSION;
  findingId: string;
  tenantId: string;
  detectionType: string;
  verdict: 'VERIFIED_CONTRADICTION';
  rule: CertificateRule;
  sides: [CertificateSide, CertificateSide];
  /** Gates the engine reported passing, for the human reader. Not trusted by the verifier. */
  engineGates: string[];
  issuedAt: string;
}

export interface VerdictCertificate extends CertificateBody {
  certificateDigest: string;
}

export interface CertificateCheck {
  check: string;
  passed: boolean;
  detail: string;
}

export interface CertificateVerification {
  valid: boolean;
  checks: CertificateCheck[];
  /** Present when source texts were supplied and checked. */
  sourcesChecked: number;
}

/** Predicates with two opposing polarities. Kept separate from the detector on purpose. */
const POLAR_PREDICATES = new Set(['requiresAdditionalApproval', 'approved', 'forbidden', 'releaseReady']);

function ruleFor(a: CertifiedClaim, b: CertifiedClaim): CertificateRule | null {
  if (a.predicate !== b.predicate) return null;
  if (POLAR_PREDICATES.has(a.predicate)) {
    const pair = [a.object, b.object].sort().join('|');
    return pair === 'false|true' ? 'opposing_polarity' : null;
  }
  if (a.predicate === 'owner') return a.object !== b.object ? 'distinct_owner' : null;
  if (a.predicate.startsWith('value:')) return a.object !== b.object ? 'distinct_value' : null;
  return null;
}

/** Subject tokens: lowercase, singular, without stopwords. An independent reading of "same subject". */
function subjectKey(subject: string): string {
  const stop = new Set(['the', 'a', 'an', 'this', 'that', 'these', 'those', 'is', 'are', 'was', 'were']);
  return [
    ...new Set(
      subject
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 2 && !stop.has(w))
        .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)),
    ),
  ]
    .sort()
    .join(' ');
}

function claimOf(p: Proposition): CertifiedClaim {
  return { subject: p.subject, predicate: p.predicate, object: p.object, condition: p.condition };
}

function sameClaim(a: CertifiedClaim, b: CertifiedClaim): boolean {
  return (
    a.subject === b.subject &&
    a.predicate === b.predicate &&
    a.object === b.object &&
    (a.condition ?? null) === (b.condition ?? null)
  );
}

/** Read one statement on its own, as the verifier does. */
function rereadStatement(side: Pick<CertificateSide, 'statement' | 'evidenceId'>): CertifiedClaim[] {
  const record: EvidenceRecord = {
    id: side.evidenceId,
    tenantId: 'verifier',
    sourceSystem: 'manual',
    sourceObjectId: side.evidenceId,
    canonicalUrl: null,
    extractedText: side.statement,
    sourceVersion: 'certificate',
    observedAt: new Date(0).toISOString(),
    sourceUpdatedAt: new Date(0).toISOString(),
    contentDigest: '',
    accessContext: { userId: 'verifier', retrievedVia: 'manual' },
    extractionMethod: 'manual_entry',
    verification: 'unverified',
    staleness: 'current',
  };
  return normalizeEvidence(record)
    .filter((p) => !p.inferred && p.originalText === side.statement)
    .map(claimOf);
}

/**
 * Build a certificate for a VERIFIED finding from the propositions and
 * evidence the analysis used. Returns null for any other status, or when the
 * finding's claims cannot be located (then nothing is certified).
 */
export async function buildCertificate(
  finding: Finding,
  propositions: Proposition[],
  evidence: EvidenceRecord[],
  engineGates: string[] = [],
  now: Date = new Date(),
): Promise<VerdictCertificate | null> {
  if (finding.status !== 'VERIFIED_CONTRADICTION' || finding.competingClaims.length !== 2) return null;
  const sides: CertificateSide[] = [];
  for (const claim of finding.competingClaims) {
    const p = propositions.find(
      (x) => x.evidenceId === claim.evidenceId && x.originalText === claim.statement,
    );
    if (!p || p.inferred) return null;
    const source = evidence.find((e) => e.id === claim.evidenceId);
    sides.push({
      evidenceId: p.evidenceId,
      sourceSystem: p.sourceSystem,
      sourceObjectId: p.sourceObjectId,
      statement: p.originalText,
      statementDigest: await sha256Hex(p.originalText),
      sourceDigest: source ? await sha256Hex(source.extractedText) : null,
      claim: claimOf(p),
    });
  }
  const rule = ruleFor(sides[0]!.claim, sides[1]!.claim);
  if (!rule) return null;
  const body: CertificateBody = {
    kind: CERTIFICATE_KIND,
    version: CERTIFICATE_VERSION,
    findingId: finding.findingId,
    tenantId: finding.tenantId,
    detectionType: finding.type,
    verdict: 'VERIFIED_CONTRADICTION',
    rule,
    sides: [sides[0]!, sides[1]!],
    engineGates,
    issuedAt: now.toISOString(),
  };
  return { ...body, certificateDigest: await digestPayload(body) };
}

/** Certify every verified finding of one analysis. */
export async function certifyFindings(
  findings: Finding[],
  propositions: Proposition[],
  evidence: EvidenceRecord[],
  now: Date = new Date(),
): Promise<VerdictCertificate[]> {
  const out: VerdictCertificate[] = [];
  const byId = new Map(evidence.map((e) => [e.id, e]));
  // First proposition per (evidence, statement), as a linear find would return.
  const byClaim = new Map<string, Proposition>();
  for (const p of propositions) {
    const k = `${p.evidenceId}\u0000${p.originalText}`;
    if (!byClaim.has(k)) byClaim.set(k, p);
  }
  const claim = (c: { evidenceId: string; statement: string } | undefined) =>
    c ? byClaim.get(`${c.evidenceId}\u0000${c.statement}`) : undefined;
  const memo = newVerificationMemo();
  for (const f of findings) {
    const [ca, cb] = f.competingClaims;
    const pa = claim(ca);
    const pb = claim(cb);
    // The engine's own gate trail, kept for the reader; the verifier ignores it.
    const gates =
      pa && pb
        ? verifyCandidate(pa, pb, byId, now, memo)
            .steps.filter((s) => s.passed)
            .map((s) => `${s.step}: ${s.detail}`)
        : [];
    const c = await buildCertificate(f, propositions, evidence, gates, now);
    if (c) out.push(c);
  }
  return out;
}

/**
 * Independently re-derive a certificate's verdict. `sources` optionally maps
 * evidence ids to the full source texts, to prove the quotes are genuine.
 */
export async function verifyCertificate(
  cert: unknown,
  sources: Record<string, string> = {},
): Promise<CertificateVerification> {
  const checks: CertificateCheck[] = [];
  const add = (check: string, passed: boolean, detail: string) => checks.push({ check, passed, detail });
  const done = (sourcesChecked = 0): CertificateVerification => ({
    valid: checks.length > 0 && checks.every((c) => c.passed),
    checks,
    sourcesChecked,
  });

  const c = cert as Partial<VerdictCertificate> | null;
  const shapeOk =
    !!c &&
    c.kind === CERTIFICATE_KIND &&
    c.version === CERTIFICATE_VERSION &&
    c.verdict === 'VERIFIED_CONTRADICTION' &&
    typeof c.certificateDigest === 'string' &&
    Array.isArray(c.sides) &&
    c.sides.length === 2 &&
    c.sides.every(
      (s) =>
        s &&
        typeof s.statement === 'string' &&
        typeof s.evidenceId === 'string' &&
        typeof s.statementDigest === 'string' &&
        s.claim &&
        typeof s.claim.subject === 'string' &&
        typeof s.claim.predicate === 'string' &&
        typeof s.claim.object === 'string',
    );
  add(
    'shape',
    shapeOk,
    shapeOk ? 'well-formed version 1 certificate' : 'not a version 1 verdict certificate',
  );
  if (!shapeOk) return done();
  const cv = c as VerdictCertificate;

  const { certificateDigest, ...body } = cv;
  const recomputed = await digestPayload(body);
  add(
    'seal',
    recomputed === certificateDigest,
    recomputed === certificateDigest ? 'body matches its digest' : 'body was changed after sealing',
  );

  const [a, b] = cv.sides;
  for (const [i, s] of [a, b].entries()) {
    const label = `side ${i + 1} (${s.evidenceId})`;
    const d = await sha256Hex(s.statement);
    add(
      `statement_digest_${i + 1}`,
      d === s.statementDigest,
      d === s.statementDigest ? `${label}: quote matches its digest` : `${label}: quote was altered`,
    );
    const reread = rereadStatement(s);
    const matches = reread.some((r) => sameClaim(r, s.claim));
    add(
      `reread_${i + 1}`,
      matches,
      matches
        ? `${label}: re-reading the quote yields the certified claim`
        : reread.length === 0
          ? `${label}: the quote states no explicit claim`
          : `${label}: the quote reads as ${reread.map((r) => `${r.predicate}=${r.object} on "${r.subject}"`).join('; ')}, not the certified claim`,
    );
  }

  add(
    'distinct_evidence',
    a.evidenceId !== b.evidenceId,
    a.evidenceId !== b.evidenceId ? 'two different sources' : 'both sides cite the same source',
  );

  const rule = ruleFor(a.claim, b.claim);
  add(
    'incompatibility_rule',
    rule !== null && rule === cv.rule,
    rule === null
      ? 'the two claims are not incompatible under any rule'
      : rule === cv.rule
        ? `rule ${rule} holds`
        : `claims satisfy ${rule}, certificate states ${cv.rule}`,
  );

  const sameSubject =
    a.claim.subject !== UNSPECIFIED_SUBJECT &&
    b.claim.subject !== UNSPECIFIED_SUBJECT &&
    subjectKey(a.claim.subject) !== '' &&
    subjectKey(a.claim.subject) === subjectKey(b.claim.subject);
  add(
    'same_subject',
    sameSubject,
    sameSubject
      ? `both about "${subjectKey(a.claim.subject)}"`
      : `subjects differ ("${a.claim.subject}" vs "${b.claim.subject}")`,
  );

  const overlap = conditionsOverlap(a.claim.condition, b.claim.condition);
  add(
    'conditions_overlap',
    overlap === true,
    overlap === true
      ? `conditions overlap (${a.claim.condition ?? 'unconditional'} / ${b.claim.condition ?? 'unconditional'})`
      : overlap === false
        ? 'conditions are disjoint: both claims can be true'
        : 'conditions cannot be compared',
  );

  let sourcesChecked = 0;
  for (const [i, s] of [a, b].entries()) {
    const text = sources[s.evidenceId];
    if (text === undefined) continue;
    sourcesChecked += 1;
    const d = await sha256Hex(text);
    const ok = d === s.sourceDigest && text.includes(s.statement);
    add(
      `source_${i + 1}`,
      ok,
      ok
        ? `side ${i + 1}: quote found in the supplied source, digest matches`
        : d !== s.sourceDigest
          ? `side ${i + 1}: supplied source does not match the certified digest`
          : `side ${i + 1}: quote not found in the supplied source`,
    );
  }
  return done(sourcesChecked);
}
