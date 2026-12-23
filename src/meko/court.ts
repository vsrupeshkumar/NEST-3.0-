/**
 * ContextCourt on Meko: a plan check court whose record, rulings and decision
 * traces live in one shared Meko datapack.
 *
 * Agents (each its own Meko agent_id, all on one datapack):
 *
 *   clerk    puts what the team decided on record (memory_add, one memory each)
 *            and files each version of it as a manifest (artifact_put), so a
 *            re-run finds the same record on file and adds nothing twice
 *   <author> any coding agent (Claude Code, Cursor, Codex...) submits a plan
 *   judge    asks Meko for the relevant slice of the record (context_search),
 *            runs the deterministic ContextCourt plan check over that slice,
 *            and records its turn with reasoning, plan and evidence ids
 *   auditor  remembers each STOP or REVIEW as a ruling (memory_add), promotes a
 *            STOP into the datapack's shared knowledge (memory_promote), and
 *            stores the receipt as an artifact (artifact_put)
 *
 * Because rulings are memories, the next agent's context_search finds them:
 * a plan one agent was stopped on is recognized when another agent submits it.
 *
 * Only the clerk's memories count as the record and only the auditor's as
 * rulings: anything else on the datapack tagged like them is ignored and
 * counted. Meko decides which decisions the judge reads; their words come from
 * the record itself, so no memory can put words in a decision's mouth.
 *
 * The verdict never comes from retrieval scores or a model. Meko decides what
 * the judge reads; the engine decides what it means. No evidence, no verified
 * contradiction: a plan the record does not speak to is UNCHECKED, which is
 * not a pass.
 */
import {
  buildPlanEvidence,
  checkPlan,
  planCheckReceipt,
  type PlanCheckResult,
  type PlanVerdict,
} from '../core/planCheck';
import { resetPropositionIds } from '../core/normalizer';
import type { EvidenceRecord, Vocabulary } from '../core/types';
import { buildCaseFile, missedDecisions, tryPlan, type CaseFile } from './caseFile';
import { putOnRecord, type Filed, type RecordOnFile } from './clerk';
import { MekoError, type Json, type MekoTools } from './client';
import {
  AGENTS,
  firstId,
  nonEmpty,
  openConversation,
  openDatapack,
  putArtifact,
  readTurns,
  saveTurn,
  sha256,
  strings,
  turnHash,
  type Turn,
} from './desk';
import {
  TENANT,
  byCodePoint,
  decisionContent,
  evidenceWithDigest,
  firstDay,
  inForce,
  WITHHELD,
  quoted,
  readsLikeOrders,
  isDated,
  safeDecision,
  type DecisionOnRecord,
} from './record';

export { replayDecision } from './caseFile';
export { AGENTS, SERVICE_CONVERSATION, findDatapack, openDatapack } from './desk';
export { decisionMemoryText, inForce, type DecisionOnRecord } from './record';

/** The record as ruled on during one stretch of time, when the decisions a plan touches have dates. */
export interface HistoryEra {
  /** null: before the first change date. */
  from: string | null;
  /** null: still in force. */
  until: string | null;
  verdict: PlanVerdict;
  receipt: string;
  decisionIds: string[];
  sentence: string;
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

/** Where a hit came from: one account's memory, or the datapack's knowledge base, where promoted memories live. */
export type HitSource = 'memory' | 'knowledge_base';

export interface PriorRuling {
  memoryId: string;
  receipt: string;
  verdict: string;
  text: string;
  source: HitSource;
}

export interface TraceStep {
  agent: string;
  action: string;
  detail: string;
}

export interface CourtDecision {
  planId: string;
  author: string;
  /** The plan as ruled on: hidden characters removed, personal data pseudonymized. */
  planText: string;
  expected: PlanSubmission['expected'] | null;
  verdict: PlanVerdict;
  summary: string;
  receipt: string;
  /** The same check over the whole record, stuffed into one context: the baseline. */
  baselineVerdict: PlanVerdict;
  /** The decisions Meko returned, in Meko's order. The check reads them in id order, so the receipt does not depend on it. */
  retrieved: RetrievedDecision[];
  priorRulings: PriorRuling[];
  /** The receipt of an earlier ruling that says the same thing: this question was answered before. */
  repeatOf: string | null;
  /** The plan in this run that earlier ruling was made for; null when it came from an earlier run. */
  repeatOfPlan: string | null;
  /** Memories Meko returned that are tagged as the record or a ruling but were written by another agent. */
  ignored: number;
  conflicts: PlanCheckResult['conflicts'];
  followed: PlanCheckResult['followed'];
  /** The decisions that carried the verdict, found by trying the plan again without them. Null when none did. */
  butFor: CaseFile['but_for'];
  tokensSent: number;
  tokensStuffed: number;
  mekoTokenSavings: Json | null;
  /** Meko's own band for how well the search matched, when it gives one. */
  matchQuality: string | null;
  conversations: { author: string; judge: string; auditor: string };
  rulingMemoryId: string | null;
  promoted: boolean;
  artifactHash: string | null;
  latencyMs: number;
  steps: TraceStep[];
  /** The ruling era by era, set only when a decision the plan touches has dates. The last era is the verdict above. */
  history?: HistoryEra[];
}

export interface CourtRun {
  endpoint: string;
  datapackId: string;
  datapackName: string;
  /** Whether this run made the datapack, or found one by that name. */
  datapackCreated: boolean;
  decisionsOnRecord: number;
  /** Decisions this run put on record: all of them, or none when the same record was already on file. */
  recordAdded: number;
  /** Decisions this run changed on the record, or took off it. */
  recordChanged: number;
  /** Which version of the datapack's record the run ruled on. */
  recordVersion: number;
  /** SHA-256 of the record's manifest, the artifact that says this exact record is on file. */
  recordManifest: string;
  ranAt: string;
  decisions: CourtDecision[];
}

export interface CourtOptions {
  meko: MekoTools;
  datapackName: string;
  decisions: DecisionOnRecord[];
  plans: PlanSubmission[];
  /** How many decisions the judge reads at most. */
  recallLimit?: number;
  /** How many results the judge asks Meko for: room for rulings and other memories beside the decisions. */
  searchLimit?: number;
  now?: Date;
  /** Wall clock for latency; injectable so tests are deterministic. */
  clock?: () => number;
  /** Passed through to the plan check. */
  vocabulary?: 'team' | 'science';
  /**
   * When the whole record gives a stricter verdict than what Meko returned, also read the
   * decisions behind it. For the gate, where a missed conflict costs more than a few tokens.
   */
  backstop?: boolean;
  /**
   * A version of the record already on file, to rule on as it is. Without it the clerk first files
   * `decisions`, which would undo a change made since they were read.
   */
  onFile?: RecordOnFile;
}

const AGENT_NAME = /^[A-Za-z0-9_.-]{1,64}$/;
/** An agent's name is stored on every turn it makes, so it can hold no personal data and no court role. */
export function assertAgentName(name: string): void {
  if (!AGENT_NAME.test(name) || (Object.values(AGENTS) as string[]).includes(name))
    throw new Error(
      `"${name.slice(0, 64)}" cannot be an agent name: use letters, digits, "-", "_" or ".", and not a name of the court's own agents.`,
    );
}

type CheckOpts = { vocabulary?: Vocabulary };
/** Plan check options beyond the core input: the vocabulary, only when one was asked for. */
const checkOpts = (o: CheckOpts): { vocabulary?: Vocabulary } =>
  o.vocabulary ? { vocabulary: o.vocabulary } : {};

/** Rough token estimate, the usual 4 characters per token. Same rule for both arms. */
export const tokensOf = (text: string): number => Math.ceil(text.length / 4);

const DECISION_TAG = /^\[decision ([A-Za-z0-9_.:-]+)\]\s*/;
const RULING_TAG = /^\[ruling (pc_[0-9a-f]+) (STOP|REVIEW|CLEAR|UNCHECKED)\]\s*/;

/** A decision becomes evidence exactly as a page or a ticket would. */
export const decisionEvidence = (d: DecisionOnRecord, tenantId: string): EvidenceRecord =>
  evidenceWithDigest(d, tenantId, sha256(decisionContent(d)));

export interface ContextHit {
  id: string;
  text: string;
  score: number | null;
  /** The agent that wrote it, when Meko says. */
  agentId: string | null;
  source: HitSource;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * The memories a context_search returned: the memory bucket in Meko's order,
 * then the knowledge base, where a promoted memory lives on as a chunk whose
 * `metadata_filters` name the memory and its writer. An uploaded document's
 * chunk is not a memory and is left out.
 */
export function contextHits(reply: unknown): ContextHit[] {
  const results = ((reply ?? {}) as Json).results as Json | null | undefined;
  const out: ContextHit[] = [];
  const memory = results?.memory;
  if (Array.isArray(memory)) {
    for (const it of memory as Json[]) {
      const text = nonEmpty(it.memory) ?? nonEmpty(it.text);
      const id = nonEmpty(it.id);
      if (text && id)
        out.push({ id, text, score: num(it.score), agentId: nonEmpty(it.agent_id), source: 'memory' });
    }
  }
  const kb = results?.knowledge_base;
  if (Array.isArray(kb)) {
    for (const it of kb as Json[]) {
      const f =
        it.metadata_filters && typeof it.metadata_filters === 'object' ? (it.metadata_filters as Json) : null;
      if (f && f.source !== undefined && f.source !== 'memory') continue;
      const text = nonEmpty(it.chunk_text) ?? nonEmpty(it.text);
      const id = nonEmpty(f?.memory_id) ?? nonEmpty(it.id);
      if (text && id)
        out.push({
          id,
          text,
          score: num(it.rerank_score) ?? num(it.score),
          agentId: nonEmpty(f?.agent_id),
          source: 'knowledge_base',
        });
    }
  }
  return out;
}

/**
 * Splits what Meko returned into decisions on record and earlier rulings. Only
 * the clerk puts decisions on record and only the auditor writes rulings: a
 * memory tagged as either by any other agent is not evidence, whatever it says,
 * and is counted as ignored. A hit whose writer Meko does not name is taken on
 * its tag; the words the judge reads still come from the record.
 */
export function sortHits(hits: ContextHit[], decisionsById: Map<string, DecisionOnRecord>) {
  const retrieved: RetrievedDecision[] = [];
  const rulings: PriorRuling[] = [];
  const seenDecisions = new Set<string>();
  const seenRulings = new Set<string>();
  const ignoredFrom = new Set<string>();
  let ignored = 0;
  for (const h of hits) {
    const d = DECISION_TAG.exec(h.text);
    if (d?.[1]) {
      if (h.agentId && h.agentId !== AGENTS.clerk) {
        ignored++;
        ignoredFrom.add(h.agentId);
      } else if (decisionsById.has(d[1]) && !seenDecisions.has(d[1])) {
        seenDecisions.add(d[1]);
        retrieved.push({ memoryId: h.id, decisionId: d[1], score: h.score });
      }
      continue;
    }
    const r = RULING_TAG.exec(h.text);
    if (!r?.[1] || !r[2]) continue;
    if (h.agentId && h.agentId !== AGENTS.auditor) {
      ignored++;
      ignoredFrom.add(h.agentId);
    } else if (!seenRulings.has(r[1])) {
      seenRulings.add(r[1]);
      rulings.push({
        memoryId: h.id,
        receipt: r[1],
        verdict: r[2],
        text: h.text.replace(RULING_TAG, '').trim(),
        source: h.source,
      });
    }
  }
  return { retrieved, rulings, ignored, ignoredFrom: [...ignoredFrom].sort(byCodePoint) };
}

/** Meko's band for a search, from `match_quality` as a string or an object that carries one. */
function matchBand(reply: Json | null): string | null {
  const m = reply?.match_quality;
  if (typeof m === 'string') return nonEmpty(m);
  if (m && typeof m === 'object') {
    const b = m as Json;
    return nonEmpty(b.band) ?? nonEmpty(b.quality) ?? nonEmpty(b.level);
  }
  return null;
}

/** The words a non-engineer reads: one line per step, in order. */
export function rulingSentence(d: Pick<CourtDecision, 'verdict' | 'conflicts' | 'followed'>): string {
  const stop = d.conflicts.find((c) => c.level === 'STOP') ?? d.conflicts[0];
  if ((d.verdict === 'STOP' || d.verdict === 'REVIEW') && stop) {
    return `The plan says ${quoted(stop.planQuote)} but decision ${stop.decisionEvidenceId} says ${quoted(stop.decisionQuote)}. ${readsLikeOrders(stop.reason) ? WITHHELD : stop.reason}`;
  }
  if (d.verdict === 'CLEAR') {
    const f = d.followed[0];
    return f
      ? `The plan says ${quoted(f.planQuote)}, which is what decision ${f.decisionEvidenceId} says.`
      : 'Nothing on record conflicts.';
  }
  return 'The engine could not check all of this plan against the record. That is not a pass.';
}

export async function runMekoCourt(options: CourtOptions): Promise<CourtRun> {
  for (const p of options.plans) assertAgentName(p.author);
  const opts = {
    ...options,
    decisions: (options.onFile?.decisions ?? options.decisions).map(safeDecision),
  };
  const { meko } = opts;
  const now = opts.now ?? new Date();
  const clock = opts.clock ?? (() => performance.now());
  const recallLimit = opts.recallLimit ?? 8;
  const searchLimit = Math.max(opts.searchLimit ?? recallLimit * 3, recallLimit);
  const decisionsById = new Map(opts.decisions.map((d) => [d.id, d]));
  const extra = checkOpts(opts);
  const at = now.toISOString();

  const pack = await openDatapack(meko, opts.datapackName);
  const datapackId = pack.id;

  const conversation = (agent: string, key: string, title: string) =>
    openConversation(meko, { datapackId, agent, key, title });
  const turn = (agent: string, conv: string, t: Turn) =>
    saveTurn(meko, { datapackId, agent, conversation: conv }, t);

  // 1. The clerk puts the record on file: a new version when it changed, nothing when it did not.
  const filed: Filed = opts.onFile
    ? { ...opts.onFile, alreadyOnFile: true, added: [], changed: [], removed: [] }
    : await putOnRecord(meko, datapackId, opts.decisions, now);

  const allRecord = opts.decisions.map((d) => decisionEvidence(d, TENANT));
  const stuffedTokens = tokensOf(opts.decisions.map((d) => d.text).join('\n'));
  const out: CourtDecision[] = [];
  /** Rulings this run saved, by receipt: tells a repeat within the run from one of an earlier run. */
  const ruledThisRun = new Map<string, { planId: string; author: string }>();

  for (const p of opts.plans) {
    const started = clock();
    const steps: TraceStep[] = [];
    // From here on only the safe text: what reaches Meko is what the judge rules on, never the raw submission.
    const { evidence: plan, injectionFlags } = await buildPlanEvidence(
      TENANT,
      p.author,
      p.text,
      now.toISOString(),
    );
    const planText = plan.extractedText;
    const authorConv = await conversation(p.author, `plans-${p.author}`, `${p.author} plans`);
    // The plan is the agent's answer, never the user's words. Meko extracts facts from each saved
    // user turn, and a plan that may be stopped must not become a fact in the shared datapack.
    await turn(p.author, authorConv, {
      input: `Plan ${p.id}, and have it checked before writing any code.`,
      output: `Proposed, not yet checked: "${planText}" Sent to ${AGENTS.judge}.`,
      reasoning: 'A plan is checked against what the team decided before any work starts.',
      plan: [`ask ${AGENTS.judge} for a verdict before writing code`],
      metadata: { kind: 'plan', plan_id: p.id },
      seed: `plan:${p.id}:${plan.contentDigest.slice(0, 16)}`,
    });
    steps.push({ agent: p.author, action: 'submitted a plan', detail: planText });

    // 2. The judge reads only the slice of the record Meko returns.
    const judgeConv = await conversation(AGENTS.judge, `judge-${p.id}`, `Plan check ${p.id}`);
    const search = (await meko.call('context_search', {
      query: planText,
      datapack_id: datapackId,
      agent_id: AGENTS.judge,
      conversation_id: judgeConv,
      limit: searchLimit,
    })) as Json | null;
    const sorted = sortHits(contextHits(search), decisionsById);
    // The judge reads only decisions in force when the run is made.
    const recalled = (when: string) =>
      sorted.retrieved.filter((r) => inForce(decisionsById.get(r.decisionId)!, when)).slice(0, recallLimit);
    const retrieved = recalled(at);
    const rulings = sorted.rulings;
    const quality = matchBand(search);
    const savings = search?.token_savings;
    steps.push({
      agent: AGENTS.judge,
      action: 'searched Meko (context_search)',
      detail:
        `${retrieved.length} decision(s): ${retrieved.map((r) => r.decisionId).join(', ') || 'none'}` +
        (rulings.length
          ? `; ${rulings.length} earlier ruling(s): ${rulings.map((r) => r.receipt).join(', ')}`
          : '') +
        (sorted.ignored
          ? `; ignored ${sorted.ignored} tagged memory(ies) written by ${sorted.ignoredFrom.join(', ')}, not by the clerk or auditor`
          : '') +
        (quality ? `; Meko rated the match ${quality}` : '') +
        '.',
    });

    let decisionIds = retrieved.map((r) => r.decisionId).sort(byCodePoint);
    let record = decisionIds.map((id) => decisionEvidence(decisionsById.get(id)!, TENANT));
    let trial = await tryPlan({ plan, record, now, ...extra });
    resetPropositionIds();
    const baseline = checkPlan({
      tenantId: TENANT,
      plan,
      record: allRecord.filter((e) => inForce(decisionsById.get(e.id)!, at)),
      now,
      ...extra,
    });
    const missed = opts.backstop ? missedDecisions(baseline, trial.result.verdict, new Set(decisionIds)) : [];
    if (missed.length > 0) {
      for (const id of missed)
        retrieved.push({ memoryId: filed.memoryIds.get(id) ?? '', decisionId: id, score: null });
      decisionIds = retrieved.map((r) => r.decisionId).sort(byCodePoint);
      record = decisionIds.map((id) => decisionEvidence(decisionsById.get(id)!, TENANT));
      trial = await tryPlan({ plan, record, now, ...extra });
      steps.push({
        agent: AGENTS.judge,
        action: 'read what the search missed',
        detail: `The whole record gave ${baseline.verdict}, so it also read ${missed.join(', ')}.`,
      });
    }
    const { result, receipt } = trial;
    const tokensSent = tokensOf(planText) + tokensOf(record.map((e) => e.extractedText).join('\n'));
    const tokensStuffed = tokensOf(planText) + stuffedTokens;

    const partial = { verdict: result.verdict, conflicts: result.conflicts, followed: result.followed };
    const sentence = rulingSentence(partial);
    const history = await rulingHistory({
      plan,
      candidates: sorted.retrieved.map((r) => decisionsById.get(r.decisionId)!),
      recallLimit,
      at,
      now,
      extra,
    });
    const rules = result.verdict === 'STOP' || result.verdict === 'REVIEW';
    // The same verdict for the same reason: the court answered this before, whatever else Meko returned beside it.
    const prior = rules
      ? (rulings.find((r) => r.verdict === result.verdict && r.text === sentence) ?? null)
      : null;
    const first = prior ? (ruledThisRun.get(prior.receipt) ?? null) : null;
    steps.push({ agent: AGENTS.judge, action: `ruled ${result.verdict}`, detail: sentence });
    if (prior)
      steps.push({
        agent: AGENTS.judge,
        action: 'recognized a repeat',
        detail: first
          ? `The same ruling as ${prior.receipt}, made for ${first.planId} from ${first.author} earlier in this run` +
            (prior.source === 'knowledge_base' ? ", found in the datapack's shared knowledge." : '.')
          : `The same ruling as ${prior.receipt}, already in Meko from an earlier run.`,
      });

    await turn(AGENTS.judge, judgeConv, {
      // The plan's text is in the reasoning, not the user turn (see the author's turn above).
      input: `Check plan ${p.id} from ${p.author} against the record.`,
      output: result.summary,
      reasoning: steps.map((s) => `${s.agent}: ${s.action}. ${s.detail}`).join('\n'),
      plan: [
        'context_search the datapack for this plan',
        'check the plan against the decisions returned',
        'hand the verdict to the auditor',
      ],
      metadata: {
        kind: 'plan_check',
        record_version: filed.hash,
        plan_id: p.id,
        author: p.author,
        verdict: result.verdict,
        receipt,
        decision_ids: decisionIds,
        memory_ids: retrieved.map((r) => r.memoryId),
        prior_rulings: rulings.map((r) => r.receipt),
        repeat_of: prior?.receipt ?? null,
        ignored: sorted.ignored,
        match_quality: quality,
        tokens_sent: tokensSent,
        tokens_if_stuffed: tokensStuffed,
        baseline_verdict: baseline.verdict,
      },
      seed: `judge:${p.id}:${receipt}:${filed.hash.slice(0, 16)}`,
    });
    // The auditor signs for the words Meko kept, not the ones sent: on a second run Meko keeps the first.
    const said = (await readTurns(meko, { datapackId, agent: AGENTS.judge, conversation: judgeConv }))
      .filter((t) => t.metadata.receipt === receipt && t.metadata.record_version === filed.hash)
      .at(-1);

    // 3. The auditor makes the ruling shared memory and keeps the receipt.
    const auditorConv = await conversation(AGENTS.auditor, `audit-${p.id}`, `Audit ${p.id}`);
    const newRuling = rules && !prior;
    let rulingMemoryId: string | null = null;
    let promoted = false;
    if (newRuling) {
      const reply = await meko.call('memory_add', {
        text: `[ruling ${receipt} ${result.verdict}] ${sentence}`,
        datapack_id: datapackId,
        agent_id: AGENTS.auditor,
        conversation_id: auditorConv,
        metadata: JSON.stringify({ kind: 'ruling', receipt, plan_id: p.id, verdict: result.verdict }),
      });
      rulingMemoryId = firstId(reply);
      ruledThisRun.set(receipt, { planId: p.id, author: p.author });
      steps.push({
        agent: AGENTS.auditor,
        action: 'remembered the ruling (memory_add)',
        detail: `Receipt ${receipt}.`,
      });
    }
    // A STOP nobody else can find yet: one just saved, or one an earlier run could not share.
    const toShare = rulingMemoryId ?? (prior?.source === 'memory' ? prior.memoryId : null);
    if (result.verdict === 'STOP' && toShare) {
      try {
        const pr = (await meko.call('memory_promote', {
          memory_ids: [toShare],
          datapack_id: datapackId,
          agent_id: AGENTS.auditor,
          conversation_id: auditorConv,
        })) as Json | null;
        promoted = [...strings(pr?.inserted_ids), ...strings(pr?.updated_ids)].includes(toShare);
        steps.push(
          promoted
            ? {
                agent: AGENTS.auditor,
                action: "promoted it to the datapack's shared knowledge (memory_promote)",
                detail: "Everyone on the datapack now finds it, not only this account's agents.",
              }
            : {
                agent: AGENTS.auditor,
                action: 'asked Meko to promote it (memory_promote)',
                detail: `Meko did not promote it (not found: ${strings(pr?.not_found_ids).join(', ') || 'none'}). It stays a memory this account's agents find.`,
              },
        );
      } catch (e) {
        if (!(e instanceof MekoError)) throw e;
        steps.push({
          agent: AGENTS.auditor,
          action: 'could not promote it (memory_promote)',
          detail: `Meko answered ${e.code}. It stays a memory this account's agents find.`,
        });
      }
    }
    const caseFile = await buildCaseFile({
      planId: p.id,
      author: p.author,
      plan,
      injectionFlags: [...new Set(injectionFlags)].sort(byCodePoint),
      read: retrieved.map((r) => ({
        decision: decisionsById.get(r.decisionId)!,
        memoryId: r.memoryId || null,
      })),
      trial,
      sentence,
      recordVersion: filed.hash,
      now,
      ...extra,
    });
    const receiptFile = JSON.stringify(caseFile, null, 2);
    let artifactHash: string | null = null;
    try {
      artifactHash = await putArtifact(meko, {
        datapackId,
        agent: AGENTS.auditor,
        conversation: auditorConv,
        filename: `${receipt}.json`,
        text: receiptFile,
      });
      steps.push({
        agent: AGENTS.auditor,
        action: 'stored the receipt (artifact_put)',
        detail: `${receipt}.json`,
      });
    } catch (e) {
      if (!(e instanceof MekoError)) throw e;
      steps.push({
        agent: AGENTS.auditor,
        action: 'could not store the receipt (artifact_put)',
        detail: `Meko answered ${e.code}.`,
      });
    }
    const shared = promoted || (prior?.receipt === receipt && prior.source === 'knowledge_base');
    await turn(AGENTS.auditor, auditorConv, {
      input: `Verdict ${result.verdict} on plan ${p.id}, receipt ${receipt}.`,
      output: prior
        ? 'Already ruled; receipt stored for this plan.'
        : rulingMemoryId
          ? promoted
            ? "Ruling saved and promoted to the datapack's shared knowledge."
            : 'Ruling saved as a memory.'
          : newRuling
            ? 'Ruling sent, but Meko returned no memory id.'
            : 'Nothing to remember: no conflict.',
      reasoning:
        'Only STOP and REVIEW become rulings; a CLEAR or UNCHECKED plan teaches the next agent nothing. A STOP is promoted so everyone on the datapack finds it.',
      plan: newRuling
        ? result.verdict === 'STOP'
          ? ['memory_add the ruling', 'memory_promote it to shared knowledge', 'artifact_put the receipt']
          : ['memory_add the ruling', 'artifact_put the receipt']
        : ['artifact_put the receipt'],
      metadata: {
        kind: 'audit',
        plan_id: p.id,
        receipt,
        record_version: filed.hash,
        judge_turn: said ? turnHash(said) : null,
        // A ruling the same receipt already has, saved for this plan or another, or by a run that died.
        ruling_memory_id: rulingMemoryId ?? (prior?.receipt === receipt ? prior.memoryId : null),
        promoted: shared,
        artifact_hash: artifactHash,
      },
      // A run that could not store the case file, or share the ruling, may be followed by one that can.
      seed: `audit:${p.id}:${receipt}:${filed.hash.slice(0, 16)}:${artifactHash ? 'filed' : 'unfiled'}:${shared ? 'shared' : 'own'}`,
    });

    out.push({
      planId: p.id,
      author: p.author,
      planText,
      expected: p.expected ?? null,
      verdict: result.verdict,
      summary: result.summary,
      receipt,
      baselineVerdict: baseline.verdict,
      retrieved,
      priorRulings: rulings,
      repeatOf: prior?.receipt ?? null,
      repeatOfPlan: first?.planId ?? null,
      ignored: sorted.ignored,
      conflicts: result.conflicts,
      followed: result.followed,
      butFor: caseFile.but_for,
      tokensSent,
      tokensStuffed,
      mekoTokenSavings: savings && typeof savings === 'object' ? (savings as Json) : null,
      matchQuality: quality,
      conversations: { author: authorConv, judge: judgeConv, auditor: auditorConv },
      rulingMemoryId,
      promoted,
      artifactHash,
      latencyMs: Math.round(clock() - started),
      steps,
      ...(history ? { history } : {}),
    });
  }

  return {
    endpoint: meko.endpoint,
    datapackId,
    datapackName: opts.datapackName,
    datapackCreated: pack.created,
    decisionsOnRecord: opts.decisions.length,
    recordAdded: filed.added.length,
    recordChanged: filed.changed.length + filed.removed.length,
    recordVersion: filed.number,
    recordManifest: filed.hash,
    ranAt: now.toISOString(),
    decisions: out,
  };
}

/**
 * The plan's ruling era by era. A recalled decision is relevant to the plan
 * when the plan check over that decision alone finds a conflict or an
 * agreement (it speaks to one of the plan's subjects). The change dates are
 * the from and until dates of the relevant decisions, up to the run's time;
 * each era is checked over the recalled decisions in force at its start (the
 * first era, before any change date, at the earliest time), at most
 * recallLimit of them in Meko's order, as the judge reads them. So the last
 * era is exactly the judge's ruling. A leading era with nothing in force is
 * left out. Null when no relevant decision is dated.
 */
async function rulingHistory(a: {
  plan: EvidenceRecord;
  candidates: DecisionOnRecord[];
  recallLimit: number;
  at: string;
  now: Date;
  extra: { vocabulary?: Vocabulary };
}): Promise<HistoryEra[] | null> {
  if (!a.candidates.some(isDated)) return null;
  const check = (record: EvidenceRecord[]) => {
    resetPropositionIds();
    return checkPlan({ tenantId: TENANT, plan: a.plan, record, now: a.now, ...a.extra });
  };
  const relevant = a.candidates.filter((d) => {
    const r = check([decisionEvidence(d, TENANT)]);
    return r.conflicts.length > 0 || r.followed.length > 0;
  });
  if (!relevant.some(isDated)) return null;
  const nowDay = firstDay(a.at);
  const dates = [
    ...new Set(
      relevant
        .flatMap((d) => [d.from, d.until])
        .filter((x): x is string => !!x)
        .map(firstDay)
        .filter((x) => x <= nowDay),
    ),
  ].sort(byCodePoint);
  const starts: (string | null)[] = [null, ...dates];
  const eras: HistoryEra[] = [];
  for (let i = 0; i < starts.length; i++) {
    const from = starts[i] ?? null;
    const when = from ?? '0000-01-01';
    const inEra = a.candidates.filter((d) => inForce(d, when)).slice(0, a.recallLimit);
    if (i === 0 && inEra.length === 0) continue;
    const decisionIds = inEra.map((d) => d.id).sort(byCodePoint);
    const record = decisionIds.map((id) =>
      decisionEvidence(
        inEra.find((d) => d.id === id)!,
        TENANT,
      ),
    );
    const result = check(record);
    eras.push({
      from,
      until: starts[i + 1] ?? null,
      verdict: result.verdict,
      receipt: await planCheckReceipt(a.plan, record, result),
      decisionIds,
      sentence: rulingSentence(result),
    });
  }
  return eras;
}
