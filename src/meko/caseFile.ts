/**
 * The case file: one ruling and everything it was made on, in one file.
 *
 * The auditor files it as a Meko artifact, named by its content. It holds the
 * plan as ruled on, every decision the judge read word for word, the as-of
 * time and the vocabulary, so anyone can try the case again from the file
 * alone: no copy of the record, no access to the process that ruled, no model.
 *
 * Trying it again checks the file against itself. Each decision must still
 * hash to its digest, every quote must be in the text it is quoted from, and
 * the plan check must reach the same verdict and the same receipt. That shows
 * the ruling follows from what it cites. It does not show who filed it: a
 * file made up whole adds up too, which is what the seal is for (seal.ts).
 *
 * A file read back from Meko is untrusted input and is parsed as such.
 * Browser-safe.
 */
import { z } from 'zod';
import { butForTest, type ButFor } from '../core/causation';
import {
  buildPlanEvidence,
  checkPlan,
  planCheckReceipt,
  planEvidenceFrom,
  type PlanCheckResult,
  type PlanVerdict,
} from '../core/planCheck';
import { resetPropositionIds } from '../core/normalizer';
import type { EvidenceRecord, Vocabulary } from '../core/types';
import { TENANT, byCodePoint, evidenceOf, inForce, type DecisionOnRecord } from './record';

export const CASE_FILE_VERSION = 2;

const VERDICT = z.enum(['STOP', 'REVIEW', 'CLEAR', 'UNCHECKED']);

const decisionRead = z.object({
  id: z.string().min(1),
  text: z.string(),
  source: z.enum(['confluence', 'jira', 'manual']),
  stale: z.boolean().optional(),
  restricted: z.boolean().optional(),
  from: z.string().optional(),
  until: z.string().optional(),
  cite: z.string().optional(),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  /** The Meko memory the judge found it by. */
  memory_id: z.string().nullable(),
});

const caseFileSchema = z.object({
  kind: z.literal('contextcourt-case'),
  version: z.literal(CASE_FILE_VERSION),
  receipt: z.string().regex(/^pc_[0-9a-f]{16}$/),
  plan_id: z.string(),
  author: z.string(),
  verdict: VERDICT,
  summary: z.string(),
  sentence: z.string(),
  /** The day the ruling was made for: decides which dated decisions and exceptions are in force. */
  as_of: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'not a time'),
  vocabulary: z.enum(['team', 'science']),
  /** The version of the record it was ruled on: the hash of the clerk's manifest. */
  record_version: z.string().regex(/^[0-9a-f]{64}$/),
  /** The plan as ruled on: hidden characters removed, personal data pseudonymized. */
  plan: z.string(),
  /** Injection techniques found in the plan as submitted. */
  injection_flags: z.array(z.string()),
  record: z.array(decisionRead),
  conflicts: z.array(
    z.object({
      level: z.enum(['STOP', 'REVIEW']),
      type: z.string(),
      planQuote: z.string(),
      decisionQuote: z.string(),
      decisionEvidenceId: z.string(),
      decisionSource: z.object({ system: z.string(), objectId: z.string() }),
      reason: z.string(),
      witness: z
        .object({
          amount: z.number(),
          unit: z.string().optional(),
          decisionApplies: z.boolean(),
          planApplies: z.boolean(),
        })
        .optional(),
    }),
  ),
  followed: z.array(
    z.object({ planQuote: z.string(), decisionQuote: z.string(), decisionEvidenceId: z.string() }),
  ),
  /** Decisions on record that contradict each other about this plan. Kept since 0.18. */
  disputes: z.array(z.object({ quotes: z.array(z.string()), evidenceIds: z.array(z.string()) })).optional(),
  but_for: z
    .object({
      set: z.array(z.string()),
      without: VERDICT,
      smallest: z.boolean(),
      each: z.array(z.object({ decisionId: z.string(), without: VERDICT })),
    })
    .nullable(),
});

export type CaseFile = z.infer<typeof caseFileSchema>;
export type DecisionRead = CaseFile['record'][number];

export interface Trial {
  result: PlanCheckResult;
  receipt: string;
}

/** One plan held against some decisions, in id order, and the receipt it comes to. */
export async function tryPlan(a: {
  plan: EvidenceRecord;
  record: EvidenceRecord[];
  now: Date;
  vocabulary?: Vocabulary;
}): Promise<Trial> {
  const record = [...a.record].sort((x, y) => byCodePoint(x.id, y.id));
  resetPropositionIds();
  const result = checkPlan({
    tenantId: TENANT,
    plan: a.plan,
    record,
    now: a.now,
    ...(a.vocabulary ? { vocabulary: a.vocabulary } : {}),
  });
  return { result, receipt: await planCheckReceipt(a.plan, record, result) };
}

export const STRICTNESS: Record<PlanVerdict, number> = { STOP: 3, REVIEW: 2, UNCHECKED: 1, CLEAR: 0 };

/** The decisions behind a stricter ruling that were not read, or none when it is not stricter. */
export function missedDecisions(
  whole: PlanCheckResult,
  got: PlanVerdict,
  read: ReadonlySet<string>,
): string[] {
  if (STRICTNESS[whole.verdict] <= STRICTNESS[got]) return [];
  const behind = [
    ...whole.conflicts.map((c) => c.decisionEvidenceId),
    ...whole.disputes.flatMap((x) => x.evidenceIds),
  ];
  return [...new Set(behind)].filter((id) => !read.has(id));
}

/** The decision without what the case file adds to it. */
export const decisionOf = ({ digest: _d, memory_id: _m, ...d }: DecisionRead): DecisionOnRecord => d;

export interface CaseInput {
  planId: string;
  author: string;
  plan: EvidenceRecord;
  injectionFlags: string[];
  read: Array<{ decision: DecisionOnRecord; memoryId: string | null }>;
  trial: Trial;
  sentence: string;
  recordVersion: string;
  now: Date;
  vocabulary?: Vocabulary;
}

export async function buildCaseFile(c: CaseInput): Promise<CaseFile> {
  const read = [...c.read].sort((a, b) => byCodePoint(a.decision.id, b.decision.id));
  const evidence = await Promise.all(read.map((r) => evidenceOf(r.decision)));
  const cause = butForTest({
    tenantId: TENANT,
    plan: c.plan,
    record: evidence,
    now: c.now,
    ...(c.vocabulary ? { vocabulary: c.vocabulary } : {}),
  });
  const { result } = c.trial;
  return {
    kind: 'contextcourt-case',
    version: CASE_FILE_VERSION,
    receipt: c.trial.receipt,
    plan_id: c.planId,
    author: c.author,
    verdict: result.verdict,
    summary: result.summary,
    sentence: c.sentence,
    as_of: c.now.toISOString(),
    vocabulary: c.vocabulary ?? 'team',
    record_version: c.recordVersion,
    plan: c.plan.extractedText,
    injection_flags: c.injectionFlags,
    record: read.map(({ decision: d, memoryId }, i) => ({
      id: d.id,
      text: d.text,
      source: d.source,
      ...(d.stale ? { stale: true } : {}),
      ...(d.restricted ? { restricted: true } : {}),
      ...(d.from !== undefined ? { from: d.from } : {}),
      ...(d.until !== undefined ? { until: d.until } : {}),
      ...(d.cite !== undefined ? { cite: d.cite } : {}),
      digest: evidence[i]!.contentDigest,
      memory_id: memoryId,
    })),
    conflicts: result.conflicts,
    followed: result.followed,
    disputes: result.disputes.map((d) => ({ quotes: [...d.quotes], evidenceIds: [...d.evidenceIds] })),
    but_for: cause && butForOnFile(cause),
  };
}

const butForOnFile = ({ set, without, smallest, each }: ButFor): NonNullable<CaseFile['but_for']> => ({
  set,
  without,
  smallest,
  each,
});

/** The case file in some bytes, or why they are not one. */
export function parseCaseFile(
  text: string,
): { file: CaseFile; problem: null } | { file: null; problem: string } {
  const no = (problem: string) => ({ file: null, problem }) as const;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return no('it is not JSON');
  }
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (o.kind !== 'contextcourt-case')
    return typeof o.receipt === 'string' && o.receipt.startsWith('pc_')
      ? no(
          'it was filed before case files held the plan and the decisions, so it cannot be tried again alone',
        )
      : no('it is not a ContextCourt case file');
  const parsed = caseFileSchema.safeParse(raw);
  if (parsed.success) return { file: parsed.data, problem: null };
  const issue = parsed.error.issues[0];
  return no(`its ${issue?.path.join('.') || 'content'} is wrong (${issue?.message ?? 'invalid'})`);
}

export interface Retry {
  ok: boolean;
  verdict: PlanVerdict;
  receipt: string;
  /** Every way the file does not add up, in plain words. Empty when it does. */
  problems: string[];
}

/** Try the case again from its file alone, and check the file against itself. */
export async function tryAgain(f: CaseFile): Promise<Retry> {
  const problems: string[] = [];
  const record = await Promise.all(f.record.map((d) => evidenceOf(decisionOf(d))));
  const textOf = new Map(f.record.map((d) => [d.id, d.text]));
  f.record.forEach((d, i) => {
    if (record[i]!.contentDigest !== d.digest)
      problems.push(`decision ${d.id} no longer matches its digest: its words or dates were changed`);
  });
  for (const q of [...f.conflicts, ...f.followed]) {
    if (!f.plan.includes(q.planQuote)) problems.push(`the quote "${q.planQuote}" is not in the plan`);
    if (!textOf.get(q.decisionEvidenceId)?.includes(q.decisionQuote))
      problems.push(`the quote "${q.decisionQuote}" is not in decision ${q.decisionEvidenceId}`);
  }
  const { result, receipt } = await tryPlan({
    plan: await planEvidenceFrom(TENANT, f.author, f.plan, f.as_of),
    record,
    now: new Date(f.as_of),
    vocabulary: f.vocabulary,
  });
  if (result.verdict !== f.verdict)
    problems.push(`the verdict on file is ${f.verdict}, but the case comes to ${result.verdict}`);
  if (receipt !== f.receipt)
    problems.push(`the receipt on file is ${f.receipt}, but the case comes to ${receipt}`);
  return { ok: problems.length === 0, verdict: result.verdict, receipt, problems };
}

/**
 * Replay a decision from its trace: the same plan against the same decisions
 * (by the ids the trace recorded) must give the same receipt. A different
 * receipt means the record or the engine changed since the decision was made.
 */
export async function replayDecision(
  trace: { planText: string; author: string; receipt: string; decisionIds: string[] },
  decisions: readonly DecisionOnRecord[],
  now: Date,
  opts: { vocabulary?: Vocabulary } = {},
): Promise<{ receipt: string; matches: boolean; verdict: PlanVerdict; missing: string[] }> {
  const byId = new Map(decisions.map((d) => [d.id, d]));
  const missing = trace.decisionIds.filter((id) => !byId.has(id)).sort(byCodePoint);
  const at = now.toISOString();
  // The same as-of filter the judge applied: a decision not in force then was not read then.
  const read = trace.decisionIds.flatMap((id) => {
    const d = byId.get(id);
    return d && inForce(d, at) ? [d] : [];
  });
  const { evidence: plan } = await buildPlanEvidence(TENANT, trace.author, trace.planText, at);
  const { result, receipt } = await tryPlan({
    plan,
    record: await Promise.all(read.map(evidenceOf)),
    now,
    ...opts,
  });
  return {
    receipt,
    matches: receipt === trace.receipt && missing.length === 0,
    verdict: result.verdict,
    missing,
  };
}
