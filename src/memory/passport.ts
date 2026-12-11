/**
 * Context Passport service: one path for the Forge resolver and the browser
 * sandbox. It gathers what the engine already stored for an issue (latest
 * trace with its evidence snapshot, the case's findings, the proposals and
 * the drift mark), re-checks which sources the requester can read NOW, and
 * returns a draft for a person to review. Sealing happens after review.
 *
 * The audit ledger records that a passport was sealed (issue, audience,
 * digest, counts), never its content.
 */
import { z } from 'zod';
import { recordAuditEvent, type AuditSink } from '../audit/auditLog';
import { digestPayload } from '../core/digest';
import {
  draftPassport,
  PassportError,
  sealPassport,
  signPassport,
  type Passport,
  type PassportDraft,
  type PassportReview,
  type PassportSource,
} from '../core/passport';
import { keyFingerprint, type SigningKey } from '../core/passportSignature';
import type { Finding } from '../core/types';
import type { KvsLike } from '../storage/caseStore';
import { MemoryService } from './service';

export const passportRequestSchema = z.object({
  issueKey: z.string().regex(/^[A-Z][A-Z0-9_]*-\d+$/, 'issue key like PAY-142 required'),
});

export const passportSealSchema = passportRequestSchema.extend({
  audience: z.enum(['teammate', 'external', 'ai']),
  excludeEvidenceIds: z.array(z.string().max(200)).max(500).default([]),
  note: z.string().max(1000).nullable().optional(),
  reviewBy: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  confirmed: z.literal(true, { message: 'confirm that you reviewed what will be shared' }),
});

export interface PassportDeps {
  kvs: KvsLike;
  /** The case's stored findings for this issue. */
  findings: (tenantId: string, issueKey: string) => Promise<Finding[]>;
  proposals: (tenantId: string, issueKey: string) => Promise<NonNullable<PassportSource['proposals']>>;
  /**
   * Evidence ids the requester may read now. Live: checked as the user
   * against Jira/Confluence; failures withhold (fail closed). Omit only where
   * every record is the requester's own (the sandbox).
   */
  canRead?: (
    tenantId: string,
    userId: string,
    evidence: Array<{ id: string; sourceObjectId: string }>,
  ) => Promise<Set<string>>;
  audit?: AuditSink;
  engineVersion?: string;
  now?: () => Date;
  /**
   * The installation's signing key and how it names itself. When present,
   * every sealed passport is also signed. Null means signing is unavailable
   * right now: the passport is sealed unsigned and says so.
   */
  signer?: (tenantId: string) => Promise<{ key: SigningKey; label: string } | null>;
}

export type DraftResult =
  { status: 'OK'; draft: PassportDraft } | { status: 'NOT_FOUND' | 'INVALID_INPUT'; error: string };

export async function draftPassportFor(
  deps: PassportDeps,
  tenantId: string,
  userId: string,
  payload: unknown,
): Promise<DraftResult> {
  const req = passportRequestSchema.safeParse(payload);
  if (!req.success)
    return { status: 'INVALID_INPUT', error: req.error.issues[0]?.message ?? 'invalid input' };
  const issueKey = req.data.issueKey;
  const inputs = await new MemoryService(deps.kvs).passportInputs(tenantId, issueKey);
  if (!inputs) return { status: 'NOT_FOUND', error: `no analysis of ${issueKey} yet: analyze it first` };
  const readable = deps.canRead ? await deps.canRead(tenantId, userId, inputs.trace.snapshot) : undefined;
  const draft = await draftPassport({
    tenantId,
    issueKey,
    trace: inputs.trace,
    findings: await deps.findings(tenantId, issueKey),
    proposals: await deps.proposals(tenantId, issueKey),
    drift: inputs.drift,
    readableEvidenceIds: readable,
    requester: userId,
    now: (deps.now ?? (() => new Date()))(),
    engineVersion: deps.engineVersion,
  });
  return { status: 'OK', draft };
}

export type SealResult =
  | { status: 'OK'; passport: Passport }
  | { status: 'NOT_FOUND' | 'INVALID_INPUT' | 'NOT_REVIEWED'; error: string };

/**
 * Seal re-drafts on the server from stored state and applies the review;
 * a client cannot hand in its own body to be sealed.
 */
export async function sealPassportFor(
  deps: PassportDeps,
  tenantId: string,
  userId: string,
  payload: unknown,
): Promise<SealResult> {
  const req = passportSealSchema.safeParse(payload);
  if (!req.success) {
    const notReviewed = req.error.issues.some((i) => i.path[0] === 'confirmed');
    return {
      status: notReviewed ? 'NOT_REVIEWED' : 'INVALID_INPUT',
      error: req.error.issues[0]?.message ?? 'invalid input',
    };
  }
  const d = await draftPassportFor(deps, tenantId, userId, { issueKey: req.data.issueKey });
  if (d.status !== 'OK') return d;
  const now = (deps.now ?? (() => new Date()))();
  const review: PassportReview = {
    reviewer: userId,
    audience: req.data.audience,
    excludeEvidenceIds: req.data.excludeEvidenceIds,
    note: req.data.note ?? null,
    reviewBy: req.data.reviewBy ?? null,
    confirmed: req.data.confirmed,
  };
  let passport: Passport;
  try {
    passport = await sealPassport(d.draft, review, now);
  } catch (e) {
    if (e instanceof PassportError && e.code === 'NOT_REVIEWED')
      return { status: 'NOT_REVIEWED', error: e.message };
    throw e;
  }
  // Signing never blocks a handoff: if the key is unavailable the passport is
  // sealed unsigned, and the reader's check says "unsigned" rather than lying.
  const signer = deps.signer ? await deps.signer(tenantId).catch(() => null) : null;
  if (signer) passport = await signPassport(passport, signer.key, signer.label, now);
  if (deps.audit) {
    await recordAuditEvent(
      deps.audit,
      {
        tenantId,
        actor: userId,
        action: 'passport_sealed',
        target: req.data.issueKey,
        result: 'success',
        // Ids and the seal only: the ledger never holds passport text.
        linkedEvidenceIds: passport.evidence.map((e) => e.id),
        requestFingerprint: await digestPayload({
          action: 'passport_sealed',
          audience: passport.audience,
          seal: passport.seal.digest,
          withheld: passport.withheld.length,
          signedBy: passport.signature ? await keyFingerprint(passport.signature.publicKey) : null,
        }),
      },
      now,
    );
  }
  return { status: 'OK', passport };
}
