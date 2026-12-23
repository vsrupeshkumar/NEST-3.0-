/**
 * ContextCourt on Meko: a plan check court whose record, rulings and decision
 * traces live in one shared Meko datapack.
 *
 * Agents (each its own Meko agent_id, all on one datapack):
 *
 *   clerk    puts what the team decided on record (memory_add, one memory each)
 *            and files a manifest of it last (artifact_put), so a re-run finds
 *            the same record on file and adds nothing twice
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
import { MekoError, type Json, type MekoTools } from './client';

export const AGENTS = {
  clerk: 'contextcourt-clerk',
  judge: 'contextcourt-judge',
  auditor: 'contextcourt-auditor',
} as const;

const TENANT = 'contextcon';

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const base64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64');
/** Code-point order: the same on every machine, unlike a locale's. */
const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Meko wants a conversation_id on almost every tool, the datapack tools included,
 * which run before any conversation can exist. A fixed id stands in there, as
 * Meko's own CLI does; Meko uses it only to file the call's trace.
 */
export const SERVICE_CONVERSATION = sha256('contextcourt-service').slice(0, 32);

export interface DecisionOnRecord {
  id: string;
  text: string;
  /** `manual` is for a cited record outside Atlassian, such as a textbook or a standard. */
  source: Extract<SourceSystem, 'confluence' | 'jira' | 'manual'>;
  stale?: boolean;
  restricted?: boolean;
  /** First day the decision is in force (ISO date; `YYYY` or `YYYY-MM` mean their first day). */
  from?: string;
  /** First day it is no longer in force, same format. */
  until?: string;
  /** Where the decision is written down, e.g. a standard and its clause. */
  cite?: string;
}

/** A partial ISO date as its first day: `1995` is `1995-01-01`, `2019-05` is `2019-05-01`. */
const firstDay = (date: string): string =>
  /^\d{4}$/.test(date) ? `${date}-01-01` : /^\d{4}-\d{2}$/.test(date) ? `${date}-01` : date;

const isDated = (d: DecisionOnRecord): boolean => d.from !== undefined || d.until !== undefined;

/** Whether the decision is in force at `at`: from is inclusive, until exclusive. */
export function inForce(d: Pick<DecisionOnRecord, 'from' | 'until'>, at: string): boolean {
  const t = firstDay(at);
  return (!d.from || firstDay(d.from) <= t) && (!d.until || t < firstDay(d.until));
}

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
}

type CheckOpts = { vocabulary?: 'team' | 'science' };
/** Plan check options beyond the core input, typed locally so this compiles before checkPlan knows them. */
const checkOpts = (o: CheckOpts): Record<string, never> =>
  (o.vocabulary ? { vocabulary: o.vocabulary } : {}) as Record<string, never>;

/** Rough token estimate, the usual 4 characters per token. Same rule for both arms. */
export const tokensOf = (text: string): number => Math.ceil(text.length / 4);

const DECISION_TAG = /^\[decision ([A-Za-z0-9_.:-]+)\]\s*/;
const RULING_TAG = /^\[ruling (pc_[0-9a-f]+) (STOP|REVIEW|CLEAR|UNCHECKED)\]\s*/;

const dating = (d: DecisionOnRecord): string =>
  `(in force${d.from ? ` from ${d.from}` : ''}${d.until ? ` until ${d.until}` : ''}${d.cite ? `; ${d.cite}` : ''})`;

/** Undated decisions are their tag and text; a dated one adds when it is in force and its cite. */
export const decisionMemoryText = (d: DecisionOnRecord): string =>
  isDated(d) ? `[decision ${d.id}] ${d.text} ${dating(d)}` : `[decision ${d.id}] ${d.text}`;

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
    // A dated decision's dates are part of its content; an undated one's digest is as it always was.
    contentDigest: isDated(d)
      ? sha256(`${d.source}:${d.id}:${d.text}:${d.from ?? ''}:${d.until ?? ''}`)
      : sha256(`${d.source}:${d.id}:${d.text}`),
    accessContext: { userId: 'meko', retrievedVia: d.source },
    extractionMethod: 'text_pattern',
    verification: d.restricted ? 'access-restricted' : 'unverified',
    staleness: d.stale ? 'stale' : 'current',
  };
}

/**
 * What the clerk files once the record is on: each decision's id, source, flags
 * and content digest in id order, and the datapack it was filed in.
 * Content-addressed, so the same record on the same datapack is the same file.
 */
export function recordManifest(datapackId: string, decisions: DecisionOnRecord[]): string {
  return JSON.stringify(
    {
      kind: 'contextcourt-record',
      datapack_id: datapackId,
      decisions: [...decisions]
        .sort((a, b) => byCodePoint(a.id, b.id))
        .map((d) => ({
          id: d.id,
          source: d.source,
          stale: !!d.stale,
          restricted: !!d.restricted,
          digest: decisionEvidence(d, TENANT).contentDigest,
          ...(isDated(d)
            ? { from: d.from ?? null, until: d.until ?? null, ...(d.cite ? { cite: d.cite } : {}) }
            : {}),
        })),
    },
    null,
    2,
  );
}

export interface ContextHit {
  id: string;
  text: string;
  score: number | null;
  /** The agent that wrote it, when Meko says. */
  agentId: string | null;
  source: HitSource;
}

const nonEmpty = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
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

const firstId = (reply: unknown): string | null => {
  const results = ((reply ?? {}) as Json).results;
  const first = Array.isArray(results) ? (results[0] as Json | undefined) : undefined;
  return typeof first?.id === 'string' ? first.id : null;
};

const conversationId = (reply: unknown): string => {
  const r = (reply ?? {}) as Json;
  const id = String(r.id ?? r.conversation_id ?? '');
  if (!id) throw new MekoError('conversation_create returned no id', 'bad_reply');
  return id;
};

const ids = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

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

/** The id of the datapack with exactly this name, or null. Only lists: it never makes one. */
export async function findDatapack(meko: MekoTools, name: string): Promise<string | null> {
  const reply = await meko.call('datapack_list', { conversation_id: SERVICE_CONVERSATION, query: name });
  const rows = (
    Array.isArray(reply)
      ? reply
      : Array.isArray((reply as Json | null)?.datapacks)
        ? ((reply as Json).datapacks as unknown[])
        : []
  ) as Json[];
  // One this account owns before one shared with it.
  const named = rows
    .filter((r) => (r.datapack_name ?? r.name) === name)
    .sort((a, b) => Number(a.grant !== 'owner') - Number(b.grant !== 'owner'));
  for (const r of named) {
    const id = nonEmpty(r.datapack_id) ?? nonEmpty(r.id);
    if (id) return id;
  }
  return null;
}

/** Finds the datapack by its exact name, or makes it. Meko refuses a taken name with CONFLICT. */
export async function openDatapack(meko: MekoTools, name: string): Promise<{ id: string; created: boolean }> {
  const find = () => findDatapack(meko, name);
  const existing = await find();
  if (existing) return { id: existing, created: false };
  try {
    const reply = (await meko.call('datapack_create', {
      name,
      conversation_id: SERVICE_CONVERSATION,
    })) as Json | null;
    const d = ((reply?.datapack as Json | undefined) ?? reply ?? {}) as Json;
    const id = nonEmpty(d.datapack_id) ?? nonEmpty(d.id);
    if (!id)
      throw new MekoError(
        `datapack_create returned no datapack_id: ${JSON.stringify(reply).slice(0, 200)}`,
        'bad_reply',
      );
    return { id, created: true };
  } catch (e) {
    // Someone made it between the list and the create.
    if (e instanceof MekoError && e.code === 'CONFLICT') {
      const id = await find();
      if (id) return { id, created: false };
    }
    throw e;
  }
}

/** Whether the datapack keeps an artifact with this content hash. */
async function hasArtifact(meko: MekoTools, args: Json): Promise<boolean> {
  try {
    const r = (await meko.call('artifact_get', args)) as Json | null;
    return !!r && typeof r === 'object';
  } catch (e) {
    if (e instanceof MekoError && /not[_ ]?found|expired/i.test(`${e.code} ${e.message}`)) return false;
    throw e;
  }
}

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

interface Turn {
  input: string;
  output: string;
  reasoning: string;
  /** Meko takes a turn's plan as an array of action strings. */
  plan: string[];
  metadata: Json;
  /** Makes the turn's message id deterministic, so a re-run does not store it twice. */
  seed: string;
}

export async function runMekoCourt(opts: CourtOptions): Promise<CourtRun> {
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

  const conversation = async (agent: string, key: string, title: string) =>
    conversationId(
      await meko.call('conversation_create', {
        agent_id: agent,
        datapack_id: datapackId,
        // session_id is Meko's dedup key; scoped to the datapack so another datapack's run never reconnects it.
        session_id: `contextcourt:${datapackId}:${key}`,
        title,
      }),
    );
  const turn = (agent: string, conv: string, t: Turn) =>
    meko.call('conversation_add_message', {
      agent_id: agent,
      datapack_id: datapackId,
      conversation_id: conv,
      input: t.input,
      output: t.output,
      reasoning: t.reasoning,
      plan: t.plan,
      metadata: JSON.stringify(t.metadata),
      seed: t.seed,
    });

  // 1. The clerk puts the record on file, once per record and datapack.
  const clerkConv = await conversation(AGENTS.clerk, 'record', 'ContextCourt record');
  const manifest = recordManifest(datapackId, opts.decisions);
  const manifestHash = sha256(manifest);
  const onFile = await hasArtifact(meko, {
    content_hash: manifestHash,
    datapack_id: datapackId,
    agent_id: AGENTS.clerk,
    conversation_id: clerkConv,
  });
  let recordAdded = 0;
  if (!onFile) {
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
          ...(isDated(d)
            ? { from: d.from ?? null, until: d.until ?? null, ...(d.cite ? { cite: d.cite } : {}) }
            : {}),
        }),
      });
      recordAdded++;
    }
    // Filed last, so it exists only once every decision is on record.
    await meko.call('artifact_put', {
      filename: 'contextcourt-record.json',
      content_type: 'application/json',
      content_base64: base64(manifest),
      datapack_id: datapackId,
      agent_id: AGENTS.clerk,
      conversation_id: clerkConv,
    });
  }
  const n = opts.decisions.length;
  await turn(AGENTS.clerk, clerkConv, {
    input: `Put the record of ${n} decisions on file.`,
    output: onFile
      ? `Already on file (manifest ${manifestHash.slice(0, 12)}); nothing added.`
      : `${n} decisions saved as memories in datapack ${opts.datapackName}; manifest ${manifestHash.slice(0, 12)} filed.`,
    reasoning:
      'Each decision is saved verbatim with its source and freshness, so the judge quotes it exactly. The manifest is filed last and named by its content, so a re-run with the same record finds it and adds nothing twice.',
    plan: onFile
      ? ['artifact_get the record manifest']
      : ['artifact_get the record manifest', 'memory_add each decision', 'artifact_put the record manifest'],
    metadata: {
      kind: 'record',
      decisions: opts.decisions.map((d) => d.id),
      manifest: manifestHash,
      added: recordAdded,
    },
    seed: `record:${manifestHash}`,
  });

  const allRecord = opts.decisions.map((d) => decisionEvidence(d, TENANT));
  const stuffedTokens = tokensOf(opts.decisions.map((d) => d.text).join('\n'));
  const out: CourtDecision[] = [];
  /** Rulings this run saved, by receipt: tells a repeat within the run from one of an earlier run. */
  const ruledThisRun = new Map<string, { planId: string; author: string }>();

  for (const p of opts.plans) {
    const started = clock();
    const steps: TraceStep[] = [];
    const { evidence: plan } = await buildPlanEvidence(TENANT, p.author, p.text, now.toISOString());
    const authorConv = await conversation(p.author, `plans-${p.author}`, `${p.author} plans`);
    // The plan is the agent's answer, never the user's words. Meko extracts facts from each saved
    // user turn, and a plan that may be stopped must not become a fact in the shared datapack.
    await turn(p.author, authorConv, {
      input: `Plan ${p.id}, and have it checked before writing any code.`,
      output: `Proposed, not yet checked: "${p.text}" Sent to ${AGENTS.judge}.`,
      reasoning: 'A plan is checked against what the team decided before any work starts.',
      plan: [`ask ${AGENTS.judge} for a verdict before writing code`],
      metadata: { kind: 'plan', plan_id: p.id },
      seed: `plan:${p.id}:${plan.contentDigest.slice(0, 16)}`,
    });
    steps.push({ agent: p.author, action: 'submitted a plan', detail: p.text });

    // 2. The judge reads only the slice of the record Meko returns.
    const judgeConv = await conversation(AGENTS.judge, `judge-${p.id}`, `Plan check ${p.id}`);
    const search = (await meko.call('context_search', {
      query: p.text,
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

    const decisionIds = retrieved.map((r) => r.decisionId).sort(byCodePoint);
    const record = decisionIds.map((id) => decisionEvidence(decisionsById.get(id)!, TENANT));
    resetPropositionIds();
    const result = checkPlan({ tenantId: TENANT, plan, record, now, ...extra });
    const receipt = await planCheckReceipt(plan, record, result);
    resetPropositionIds();
    const baseline = checkPlan({
      tenantId: TENANT,
      plan,
      record: allRecord.filter((e) => inForce(decisionsById.get(e.id)!, at)),
      now,
      ...extra,
    });
    const tokensSent = tokensOf(p.text) + tokensOf(record.map((e) => e.extractedText).join('\n'));
    const tokensStuffed = tokensOf(p.text) + stuffedTokens;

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
      seed: `judge:${p.id}:${receipt}`,
    });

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
      if (result.verdict === 'STOP' && rulingMemoryId) {
        try {
          const pr = (await meko.call('memory_promote', {
            memory_ids: [rulingMemoryId],
            datapack_id: datapackId,
            agent_id: AGENTS.auditor,
            conversation_id: auditorConv,
          })) as Json | null;
          promoted = [...ids(pr?.inserted_ids), ...ids(pr?.updated_ids)].includes(rulingMemoryId);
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
                  detail: `Meko did not promote it (not found: ${ids(pr?.not_found_ids).join(', ') || 'none'}). It stays a memory this account's agents find.`,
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
    }
    const receiptFile = JSON.stringify(
      {
        receipt,
        plan_id: p.id,
        author: p.author,
        verdict: result.verdict,
        summary: result.summary,
        conflicts: result.conflicts,
        followed: result.followed,
        decision_ids: decisionIds,
      },
      null,
      2,
    );
    let artifactHash: string | null = null;
    try {
      const artifact = (await meko.call('artifact_put', {
        filename: `${receipt}.json`,
        content_type: 'application/json',
        content_base64: base64(receiptFile),
        datapack_id: datapackId,
        agent_id: AGENTS.auditor,
        conversation_id: auditorConv,
      })) as Json | null;
      // The artifact's key is the SHA-256 of its bytes, which is what Meko returns.
      artifactHash = nonEmpty(artifact?.content_hash) ?? sha256(receiptFile);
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
        ruling_memory_id: rulingMemoryId,
        promoted,
        artifact_hash: artifactHash,
      },
      seed: `audit:${p.id}:${receipt}`,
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
      repeatOf: prior?.receipt ?? null,
      repeatOfPlan: first?.planId ?? null,
      ignored: sorted.ignored,
      conflicts: result.conflicts,
      followed: result.followed,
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
    recordAdded,
    recordManifest: manifestHash,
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
  extra: Record<string, never>;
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

/**
 * Replay a decision from its trace: the same plan against the same decisions
 * (by the ids the trace recorded, in id order as the court read them) must give
 * the same receipt. A different receipt means the record or the engine changed
 * since the decision was made.
 */
export async function replayDecision(
  trace: Pick<CourtDecision, 'planText' | 'author' | 'receipt'> & { decisionIds: string[] },
  decisions: DecisionOnRecord[],
  now: Date,
  opts: CheckOpts = {},
): Promise<{ receipt: string; matches: boolean; verdict: PlanVerdict; missing: string[] }> {
  const byId = new Map(decisions.map((d) => [d.id, d]));
  const traced = [...trace.decisionIds].sort(byCodePoint);
  const missing = traced.filter((id) => !byId.has(id));
  const at = now.toISOString();
  // The same as-of filter the judge applied: a decision not in force then was not read then.
  const record = traced
    .filter((id) => byId.has(id) && inForce(byId.get(id)!, at))
    .map((id) => decisionEvidence(byId.get(id)!, TENANT));
  const { evidence: plan } = await buildPlanEvidence(TENANT, trace.author, trace.planText, now.toISOString());
  resetPropositionIds();
  const result = checkPlan({ tenantId: TENANT, plan, record, now, ...checkOpts(opts) });
  const receipt = await planCheckReceipt(plan, record, result);
  return {
    receipt,
    matches: receipt === trace.receipt && missing.length === 0,
    verdict: result.verdict,
    missing,
  };
}
