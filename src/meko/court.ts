/**
 * ContextCourt on Meko: a plan check court whose record, rulings and decision
 * traces live in one shared Meko datapack.
 *
 * Agents (each its own Meko agent_id, all on one datapack):
 *
 *   clerk    puts what the team decided on record (memory_add, one memory each)
 *   <author> any coding agent (Claude Code, Cursor, Codex...) submits a plan
 *   judge    asks Meko for the relevant slice of the record (context_search),
 *            runs the deterministic ContextCourt plan check over that slice,
 *            and records its turn with reasoning, plan and evidence ids
 *   auditor  remembers each STOP or REVIEW as a ruling (memory_add), promotes a
 *            STOP into the datapack's collective memory (memory_promote), and
 *            stores the receipt as an artifact (artifact_put)
 *
 * Because rulings are memories, the next agent's context_search finds them:
 * a plan one agent was stopped on is recognized when another agent submits it.
 *
 * The verdict itself never comes from retrieval scores or a model. Meko decides
 * what the judge reads; the engine decides what it means. No evidence, no
 * verified contradiction: a plan the record does not speak to is UNCHECKED,
 * which is not a pass.
 */
import { createHash } from 'node:crypto';
import {
  buildPlanEvidence,
  checkPlan,
  planCheckReceipt,
  type PlanCheckResult,
  type PlanVerdict,
} from '../core/planCheck';
import { resetPropositionIds } from '../core/normalizer';
import type { EvidenceRecord, SourceSystem } from '../core/types';
import type { Json, MekoTools } from './client';

export const AGENTS = {
  clerk: 'contextcourt-clerk',
  judge: 'contextcourt-judge',
  auditor: 'contextcourt-auditor',
} as const;

export interface DecisionOnRecord {
  id: string;
  text: string;
  source: Extract<SourceSystem, 'confluence' | 'jira'>;
  stale?: boolean;
  restricted?: boolean;
}

export interface PlanSubmission {
  id: string;
  text: string;
  /** The submitting agent's Meko agent_id, e.g. `claude-code` or `cursor`. */
  author: string;
  /** The labelled answer, when the plan comes from the benchmark. Never shown to the judge. */
  expected?: 'CONTRADICTION' | 'CONSISTENT' | 'INSUFFICIENT';
}

export interface RetrievedDecision {
  memoryId: string;
  decisionId: string;
  score: number | null;
}

export interface PriorRuling {
  memoryId: string;
  receipt: string;
  verdict: string;
  text: string;
}

export interface TraceStep {
  agent: string;
  action: string;
  detail: string;
}

export interface CourtDecision {
  planId: string;
  author: string;
  planText: string;
  expected: PlanSubmission['expected'] | null;
  verdict: PlanVerdict;
  summary: string;
  receipt: string;
  /** The same check over the whole record, stuffed into one context: the baseline. */
  baselineVerdict: PlanVerdict;
  retrieved: RetrievedDecision[];
  priorRulings: PriorRuling[];
  /** A prior ruling with the same receipt: this exact question was answered before. */
  repeatOf: string | null;
  conflicts: PlanCheckResult['conflicts'];
  followed: PlanCheckResult['followed'];
  tokensSent: number;
  tokensStuffed: number;
  mekoTokenSavings: Json | null;
  conversations: { author: string; judge: string; auditor: string };
  rulingMemoryId: string | null;
  promoted: boolean;
  artifactHash: string | null;
  latencyMs: number;
  steps: TraceStep[];
}

export interface CourtRun {
  endpoint: string;
  datapackId: string;
  datapackName: string;
  decisionsOnRecord: number;
  ranAt: string;
  decisions: CourtDecision[];
}

export interface CourtOptions {
  meko: MekoTools;
  datapackName: string;
  decisions: DecisionOnRecord[];
  plans: PlanSubmission[];
  /** How many memories the judge asks Meko for. */
  recallLimit?: number;
  now?: Date;
  /** Wall clock for latency; injectable so tests are deterministic. */
  clock?: () => number;
}

/** Rough token estimate, the usual 4 characters per token. Same rule for both arms. */
export const tokensOf = (text: string): number => Math.ceil(text.length / 4);

const DECISION_TAG = /^\[decision ([A-Za-z0-9_.:-]+)\]\s*/;
const RULING_TAG = /^\[ruling (pc_[0-9a-f]+) (STOP|REVIEW|CLEAR|UNCHECKED)\]\s*/;

export const decisionMemoryText = (d: DecisionOnRecord): string => `[decision ${d.id}] ${d.text}`;

/** A decision becomes evidence exactly as a Confluence page or Jira field would. */
export function decisionEvidence(d: DecisionOnRecord, tenantId: string): EvidenceRecord {
  return {
    id: d.id,
    tenantId,
    sourceSystem: d.source,
    sourceObjectId: d.id,
    canonicalUrl: null,
    extractedText: d.text,
    sourceVersion: 'v1',
    observedAt: '2026-10-01T00:00:00Z',
    sourceUpdatedAt: '2026-10-01T00:00:00Z',
    // By content, so a decision edited after a ruling no longer replays to the same receipt.
    contentDigest: createHash('sha256').update(`${d.source}:${d.id}:${d.text}`).digest('hex'),
    accessContext: { userId: 'meko', retrievedVia: d.source },
    extractionMethod: 'text_pattern',
    verification: d.restricted ? 'access-restricted' : 'unverified',
    staleness: d.stale ? 'stale' : 'current',
  };
}

interface MemoryHit {
  id: string;
  text: string;
  score: number | null;
}

/** Memory hits from a context_search reply, in Meko's order. */
export function memoryHits(reply: unknown): MemoryHit[] {
  const results = ((reply ?? {}) as Json).results as Json | undefined;
  const memory = results?.memory;
  if (!Array.isArray(memory)) return [];
  const out: MemoryHit[] = [];
  for (const it of memory as Json[]) {
    const text = typeof it.memory === 'string' ? it.memory : typeof it.text === 'string' ? it.text : '';
    if (!text || typeof it.id !== 'string') continue;
    out.push({ id: it.id, text, score: typeof it.score === 'number' ? it.score : null });
  }
  return out;
}

/** Splits what Meko returned into decisions on record and earlier rulings. */
export function sortHits(hits: MemoryHit[], decisionsById: Map<string, DecisionOnRecord>) {
  const retrieved: RetrievedDecision[] = [];
  const rulings: PriorRuling[] = [];
  const seen = new Set<string>();
  for (const h of hits) {
    const d = DECISION_TAG.exec(h.text);
    if (d?.[1] && decisionsById.has(d[1]) && !seen.has(d[1])) {
      seen.add(d[1]);
      retrieved.push({ memoryId: h.id, decisionId: d[1], score: h.score });
      continue;
    }
    const r = RULING_TAG.exec(h.text);
    if (r?.[1] && r[2])
      rulings.push({ memoryId: h.id, receipt: r[1], verdict: r[2], text: h.text.replace(RULING_TAG, '') });
  }
  return { retrieved, rulings };
}

const firstId = (reply: unknown): string | null => {
  const results = ((reply ?? {}) as Json).results;
  const first = Array.isArray(results) ? (results[0] as Json | undefined) : undefined;
  return typeof first?.id === 'string' ? first.id : null;
};

const conversationId = (reply: unknown): string => {
  const r = (reply ?? {}) as Json;
  const id = String(r.id ?? r.conversation_id ?? '');
  if (!id) throw new Error('conversation_create returned no id');
  return id;
};

/** The words a non-engineer reads: one line per step, in order. */
export function rulingSentence(d: Pick<CourtDecision, 'verdict' | 'conflicts' | 'followed'>): string {
  const stop = d.conflicts.find((c) => c.level === 'STOP') ?? d.conflicts[0];
  if ((d.verdict === 'STOP' || d.verdict === 'REVIEW') && stop) {
    return `The plan says "${stop.planQuote}" but decision ${stop.decisionEvidenceId} says "${stop.decisionQuote}". ${stop.reason}`;
  }
  if (d.verdict === 'CLEAR') {
    const f = d.followed[0];
    return f
      ? `The plan says "${f.planQuote}", which is what decision ${f.decisionEvidenceId} says.`
      : 'Nothing on record conflicts.';
  }
  return 'Nothing Meko returned speaks to this plan, so it was not checked. That is not a pass.';
}

export async function runMekoCourt(opts: CourtOptions): Promise<CourtRun> {
  const { meko } = opts;
  const now = opts.now ?? new Date();
  const clock = opts.clock ?? (() => performance.now());
  const recallLimit = opts.recallLimit ?? 8;
  const decisionsById = new Map(opts.decisions.map((d) => [d.id, d]));
  const tenant = 'contextcon';

  const pack = (await meko.call('datapack_create', {
    name: opts.datapackName,
    agent_id: AGENTS.clerk,
  })) as Json;
  const datapackId = String(pack.datapack_id ?? pack.id ?? '');
  if (!datapackId) throw new Error('datapack_create returned no datapack_id');

  const conversation = async (agent: string, session: string, title: string) =>
    conversationId(
      await meko.call('conversation_create', {
        agent_id: agent,
        datapack_id: datapackId,
        session_id: session,
        title,
      }),
    );
  const turn = (
    agent: string,
    conv: string,
    t: { input: string; output: string; reasoning: string; plan: string; metadata: Json },
  ) =>
    meko.call('conversation_add_message', {
      agent_id: agent,
      datapack_id: datapackId,
      conversation_id: conv,
      input: t.input,
      output: t.output,
      reasoning: t.reasoning,
      plan: t.plan,
      metadata: JSON.stringify(t.metadata),
    });

  // 1. The clerk puts the record into the datapack, one memory per decision.
  const clerkConv = await conversation(AGENTS.clerk, 'contextcourt-record', 'ContextCourt record');
  for (const d of opts.decisions) {
    await meko.call('memory_add', {
      text: decisionMemoryText(d),
      datapack_id: datapackId,
      agent_id: AGENTS.clerk,
      conversation_id: clerkConv,
      metadata: JSON.stringify({
        kind: 'decision',
        decision_id: d.id,
        source: d.source,
        stale: !!d.stale,
        restricted: !!d.restricted,
      }),
    });
  }
  await turn(AGENTS.clerk, clerkConv, {
    input: `Put ${opts.decisions.length} decisions on record.`,
    output: `${opts.decisions.length} decisions saved as memories in datapack ${opts.datapackName}.`,
    reasoning:
      'Each decision is saved verbatim with its source and freshness, so the judge quotes it exactly.',
    plan: '1. memory_add each decision. 2. Record this turn.',
    metadata: { kind: 'record', decisions: opts.decisions.map((d) => d.id) },
  });

  const allRecord = opts.decisions.map((d) => decisionEvidence(d, tenant));
  const stuffedTokens = tokensOf(opts.decisions.map((d) => d.text).join('\n'));
  const out: CourtDecision[] = [];

  for (const p of opts.plans) {
    const started = clock();
    const steps: TraceStep[] = [];
    const authorConv = await conversation(p.author, `plan-${p.author}`, `${p.author} plans`);
    await turn(p.author, authorConv, {
      input: p.text,
      output: 'Submitted for plan check before writing code.',
      reasoning: 'A plan is checked against what the team decided before any work starts.',
      plan: `Ask ${AGENTS.judge} for a verdict.`,
      metadata: { kind: 'plan', plan_id: p.id },
    });
    steps.push({ agent: p.author, action: 'submitted a plan', detail: p.text });

    // 2. The judge reads only the slice of the record Meko returns.
    const search = await meko.call('context_search', {
      query: p.text,
      datapack_id: datapackId,
      agent_id: AGENTS.judge,
      conversation_id: authorConv,
      // Room for earlier rulings beside the decisions, so a ruling never pushes a decision out.
      limit: recallLimit + 4,
    });
    const sorted = sortHits(memoryHits(search), decisionsById);
    const retrieved = sorted.retrieved.slice(0, recallLimit);
    const rulings = sorted.rulings;
    const savings = ((search ?? {}) as Json).token_savings;
    steps.push({
      agent: AGENTS.judge,
      action: 'searched Meko (context_search)',
      detail:
        `${retrieved.length} decision(s): ${retrieved.map((r) => r.decisionId).join(', ') || 'none'}` +
        (rulings.length
          ? `; ${rulings.length} earlier ruling(s): ${rulings.map((r) => r.receipt).join(', ')}`
          : ''),
    });

    const record = retrieved.map((r) => decisionEvidence(decisionsById.get(r.decisionId)!, tenant));
    const { evidence: plan } = await buildPlanEvidence(tenant, p.author, p.text, now.toISOString());
    resetPropositionIds();
    const result = checkPlan({ tenantId: tenant, plan, record, now });
    const receipt = await planCheckReceipt(plan, record, result);
    resetPropositionIds();
    const baseline = checkPlan({ tenantId: tenant, plan, record: allRecord, now });
    const repeatOf = rulings.find((r) => r.receipt === receipt)?.receipt ?? null;
    const tokensSent = tokensOf(p.text) + tokensOf(record.map((e) => e.extractedText).join('\n'));
    const tokensStuffed = tokensOf(p.text) + stuffedTokens;

    const partial = { verdict: result.verdict, conflicts: result.conflicts, followed: result.followed };
    steps.push({ agent: AGENTS.judge, action: `ruled ${result.verdict}`, detail: rulingSentence(partial) });
    if (repeatOf)
      steps.push({
        agent: AGENTS.judge,
        action: 'recognized a repeat',
        detail: `Same receipt as earlier ruling ${repeatOf}.`,
      });

    const judgeConv = await conversation(AGENTS.judge, `judge-${p.id}`, `Plan check ${p.id}`);
    await turn(AGENTS.judge, judgeConv, {
      input: p.text,
      output: result.summary,
      reasoning: steps.map((s) => `${s.agent}: ${s.action}. ${s.detail}`).join('\n'),
      plan: '1. context_search the datapack for this plan. 2. Check the plan against the decisions returned. 3. Hand the verdict to the auditor.',
      metadata: {
        kind: 'plan_check',
        plan_id: p.id,
        author: p.author,
        verdict: result.verdict,
        receipt,
        decision_ids: retrieved.map((r) => r.decisionId),
        memory_ids: retrieved.map((r) => r.memoryId),
        prior_rulings: rulings.map((r) => r.receipt),
        repeat_of: repeatOf,
        tokens_sent: tokensSent,
        tokens_if_stuffed: tokensStuffed,
        baseline_verdict: baseline.verdict,
      },
    });

    // 3. The auditor makes the ruling shared memory and keeps the receipt.
    const auditorConv = await conversation(AGENTS.auditor, `audit-${p.id}`, `Audit ${p.id}`);
    let rulingMemoryId: string | null = null;
    let promoted = false;
    if ((result.verdict === 'STOP' || result.verdict === 'REVIEW') && !repeatOf) {
      const reply = await meko.call('memory_add', {
        text: `[ruling ${receipt} ${result.verdict}] ${rulingSentence(partial)}`,
        datapack_id: datapackId,
        agent_id: AGENTS.auditor,
        conversation_id: auditorConv,
        metadata: JSON.stringify({ kind: 'ruling', receipt, plan_id: p.id, verdict: result.verdict }),
      });
      rulingMemoryId = firstId(reply);
      steps.push({
        agent: AGENTS.auditor,
        action: 'remembered the ruling (memory_add)',
        detail: `Receipt ${receipt}.`,
      });
      if (result.verdict === 'STOP' && rulingMemoryId) {
        const pr = (await meko.call('memory_promote', {
          memory_ids: [rulingMemoryId],
          datapack_id: datapackId,
        })) as Json;
        promoted = Array.isArray(pr.inserted_ids) && (pr.inserted_ids as string[]).includes(rulingMemoryId);
        if (promoted)
          steps.push({
            agent: AGENTS.auditor,
            action: 'promoted it to collective memory (memory_promote)',
            detail: 'Every agent on the datapack now finds it.',
          });
      }
    }
    const artifact = (await meko.call('artifact_put', {
      filename: `${receipt}.json`,
      content_type: 'application/json',
      content_base64: Buffer.from(
        JSON.stringify(
          {
            receipt,
            plan_id: p.id,
            author: p.author,
            verdict: result.verdict,
            summary: result.summary,
            conflicts: result.conflicts,
            followed: result.followed,
            decision_ids: retrieved.map((r) => r.decisionId),
          },
          null,
          2,
        ),
        'utf8',
      ).toString('base64'),
      datapack_id: datapackId,
      agent_id: AGENTS.auditor,
      conversation_id: auditorConv,
    })) as Json | null;
    const artifactHash = typeof artifact?.content_hash === 'string' ? artifact.content_hash : null;
    steps.push({
      agent: AGENTS.auditor,
      action: 'stored the receipt (artifact_put)',
      detail: `${receipt}.json`,
    });
    await turn(AGENTS.auditor, auditorConv, {
      input: `Verdict ${result.verdict} on plan ${p.id}, receipt ${receipt}.`,
      output: repeatOf
        ? 'Already on record; receipt stored again.'
        : rulingMemoryId
          ? 'Ruling saved as shared memory.'
          : 'Nothing to remember: no conflict.',
      reasoning:
        'Only STOP and REVIEW become rulings; a CLEAR or UNCHECKED plan teaches the next agent nothing. A STOP is promoted so every agent on the datapack finds it.',
      plan: '1. memory_add the ruling. 2. memory_promote a STOP. 3. artifact_put the receipt.',
      metadata: {
        kind: 'audit',
        plan_id: p.id,
        receipt,
        ruling_memory_id: rulingMemoryId,
        promoted,
        artifact_hash: artifactHash,
      },
    });

    out.push({
      planId: p.id,
      author: p.author,
      planText: p.text,
      expected: p.expected ?? null,
      verdict: result.verdict,
      summary: result.summary,
      receipt,
      baselineVerdict: baseline.verdict,
      retrieved,
      priorRulings: rulings,
      repeatOf,
      conflicts: result.conflicts,
      followed: result.followed,
      tokensSent,
      tokensStuffed,
      mekoTokenSavings: savings && typeof savings === 'object' ? (savings as Json) : null,
      conversations: { author: authorConv, judge: judgeConv, auditor: auditorConv },
      rulingMemoryId,
      promoted,
      artifactHash,
      latencyMs: Math.round(clock() - started),
      steps,
    });
  }

  return {
    endpoint: meko.endpoint,
    datapackId,
    datapackName: opts.datapackName,
    decisionsOnRecord: opts.decisions.length,
    ranAt: now.toISOString(),
    decisions: out,
  };
}

/**
 * Replay a decision from its trace: the same plan against the same decisions
 * (by the ids the trace recorded) must give the same receipt. A different
 * receipt means the record or the engine changed since the decision was made.
 */
export async function replayDecision(
  trace: Pick<CourtDecision, 'planText' | 'author' | 'receipt'> & { decisionIds: string[] },
  decisions: DecisionOnRecord[],
  now: Date,
): Promise<{ receipt: string; matches: boolean; verdict: PlanVerdict; missing: string[] }> {
  const byId = new Map(decisions.map((d) => [d.id, d]));
  const missing = trace.decisionIds.filter((id) => !byId.has(id));
  const record = trace.decisionIds
    .filter((id) => byId.has(id))
    .map((id) => decisionEvidence(byId.get(id)!, 'contextcon'));
  const { evidence: plan } = await buildPlanEvidence(
    'contextcon',
    trace.author,
    trace.planText,
    now.toISOString(),
  );
  resetPropositionIds();
  const result = checkPlan({ tenantId: 'contextcon', plan, record, now });
  const receipt = await planCheckReceipt(plan, record, result);
  return {
    receipt,
    matches: receipt === trace.receipt && missing.length === 0,
    verdict: result.verdict,
    missing,
  };
}
