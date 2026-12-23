/**
 * The cold audit: rebuild every ruling from Meko and try it again.
 *
 * It starts from a datapack id and nothing else: no copy of the record, no
 * trace kept in a process, no model. It lists the conversations, reads the
 * court's turns, opens each case file by its hash, compares it with the
 * judge's trace, the record version it names and the memories it cites, and
 * tries the case again from the file. It only reads.
 *
 * What it cannot show is who wrote a memory or a turn: Meko's agent_id is a
 * label the caller sends, so anyone holding the datapack's key could write a
 * whole consistent ruling. The audit catches change and loss, not a forger
 * with the key.
 */
import { MekoError, type Json, type MekoTools } from './client';
import { parseCaseFile, tryAgain, decisionOf, type CaseFile } from './caseFile';
import { isOffTheRecord, recordVersions, type RecordOnFile } from './clerk';
import {
  AGENTS,
  SERVICE_CONVERSATION,
  asJson,
  getArtifact,
  memoriesOn,
  nonEmpty,
  readTurns,
  strings,
  turnHash,
  type SavedTurn,
} from './desk';
import { decisionMemoryText, sameDecision, type DecisionOnRecord } from './record';

export type Outcome = 'reproduced' | 'record-changed' | 'does-not-add-up' | 'cannot-check';

export const OUTCOME_WORDS: Record<Outcome, string> = {
  reproduced: 'Reproduced',
  'record-changed': 'Reproduced, but the record has changed since',
  'does-not-add-up': 'Does not add up',
  'cannot-check': 'Cannot be checked',
};

export interface CaseAudit {
  planId: string;
  author: string;
  verdict: string;
  receipt: string;
  ruledAt: string;
  outcome: Outcome;
  findings: string[];
  /** The case file, when it could be read. */
  file: CaseFile | null;
  /** The turns behind this ruling, in the order they were saved: who handed what to whom. */
  handoffs: Array<{ agent: string; at: string; did: string }>;
  /** Whether every handoff left its turn: the plan, the ruling and the filed case. */
  complete: boolean;
  /** Set when the check died and was finished later from the trace. */
  resumedFrom: string | null;
  /** From the plan's turn to the filed case. Null when the plan was checked before, or the check was resumed. */
  tookMs: number | null;
  /** Estimated tokens of record and plan the judge read, and of the whole record and plan. */
  tokensRead: number | null;
  tokensWhole: number | null;
  /** For a retrial: the verdict it replaced and the decisions that changed. */
  was: { verdict: string; because: string[] } | null;
}

export interface DocketAudit {
  /** The newest version of the record, or null when the datapack holds none. */
  record: { hash: string; number: number; decisions: number } | null;
  cases: CaseAudit[];
  /** What is wrong with the docket as a whole. */
  problems: string[];
}

const PAGE = 200;
const AT_ONCE = 6;

/** Runs `f` over the items, a few at a time, and keeps their order. */
export async function each<T, R>(items: readonly T[], f: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await f(items[i]!);
      }
    }),
  );
  return out;
}

export interface CourtTurns {
  record: SavedTurn[];
  recordConversation: string | null;
  plans: SavedTurn[];
  /** The judge's rulings, then the auditor's retrials of them. */
  judged: SavedTurn[];
  audited: SavedTurn[];
}

/** Every turn the court left on the datapack, sorted by what it records. */
export async function readCourtTurns(meko: MekoTools, datapackId: string): Promise<CourtTurns> {
  const rows: Json[] = [];
  for (;;) {
    const reply = asJson(
      await meko.call('conversation_list', { datapack_id: datapackId, limit: PAGE, offset: rows.length }),
    );
    const page = Array.isArray(reply.conversations) ? reply.conversations.map(asJson) : [];
    rows.push(...page);
    if (!reply.has_more || page.length === 0) break;
  }
  const seen = new Set<string>();
  const owned = rows.flatMap((r) => {
    const conversation = nonEmpty(r.id);
    const agent = nonEmpty(r.agent_id);
    if (!conversation || !agent || seen.has(conversation)) return [];
    seen.add(conversation);
    return [{ datapackId, agent, conversation }];
  });
  const turns = (await each(owned, (c) => readTurns(meko, c))).flat();
  turns.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  // A turn counts as the clerk's, the judge's or the auditor's only from that agent.
  const by = (kind: string, agent?: string) =>
    turns.filter((t) => t.metadata.kind === kind && (!agent || t.agent === agent));
  const record = by('record', AGENTS.clerk);
  return {
    record,
    recordConversation: record[0]?.conversationId ?? null,
    plans: by('plan'),
    judged: [...by('plan_check', AGENTS.judge), ...by('retrial', AGENTS.auditor)],
    audited: by('audit', AGENTS.auditor),
  };
}

/** Whether an auditor's turn and a judge's are about one ruling. Turns from before 0.16 name no record version. */
export const sameCase = (audited: SavedTurn, judged: SavedTurn): boolean =>
  audited.metadata.plan_id === judged.metadata.plan_id &&
  audited.metadata.receipt === judged.metadata.receipt &&
  (audited.metadata.record_version === undefined ||
    audited.metadata.record_version === judged.metadata.record_version);

/** Whether a memory already says a decision ended that the record still has in force. */
const endedOnlyInMemory = (memory: string, d: DecisionOnRecord): boolean => {
  if (isOffTheRecord(memory, d.id)) return true;
  const until = / until (\d{4}-\d{2}-\d{2})(?:;[^()]*)?\)$/.exec(memory)?.[1];
  return !!until && memory === decisionMemoryText({ ...d, until });
};

/**
 * Whether a decision's memory says what it should. The memory the record still
 * uses says what the record says today. One it no longer uses was marked as off
 * the record, or left as it was when the ruling cited it.
 */
const saysItsDecision = (
  memory: string,
  today: DecisionOnRecord | null | undefined,
  said: DecisionOnRecord,
): boolean =>
  today
    ? memory === decisionMemoryText(today)
    : memory === decisionMemoryText(said) || isOffTheRecord(memory, said.id);

export async function auditDocket(meko: MekoTools, datapackId: string): Promise<DocketAudit> {
  const turns = await readCourtTurns(meko, datapackId);
  const { versions, problems } = turns.recordConversation
    ? await recordVersions(meko, datapackId, turns.recordConversation)
    : { versions: [] as RecordOnFile[], problems: [] as string[] };
  const head = versions[0] ?? null;
  const byHash = new Map(versions.map((v) => [v.hash, v]));

  // Each cited memory is fetched once, however many rulings cite it.
  const memories = new Map<string, Promise<Json | null>>();
  const memory = (id: string): Promise<Json | null> => {
    let m = memories.get(id);
    if (!m) {
      m = meko
        .call('memory_get_by_id', {
          memory_id: id,
          datapack_id: datapackId,
          conversation_id: SERVICE_CONVERSATION,
        })
        .then(asJson, (e: unknown) => {
          if (e instanceof MekoError && e.code === 'not_found') return null;
          throw e;
        });
      memories.set(id, m);
    }
    return m;
  };
  const { texts: promoted, complete } = await memoriesOn(meko, datapackId, true);

  const lost = new Set<string>();
  const unfinished = new Set<string>();
  const firstRuling = new Map<string, SavedTurn>();
  for (const t of turns.judged) {
    const plan = String(t.metadata.plan_id);
    if (t.createdAt < (firstRuling.get(plan)?.createdAt ?? '~')) firstRuling.set(plan, t);
  }
  const cases = await each(turns.judged, async (t): Promise<CaseAudit> => {
    const j = t.metadata;
    const retrial = j.kind === 'retrial';
    const planTurn = turns.plans.find((p) => p.metadata.plan_id === j.plan_id && p.agent === j.author);
    const base = {
      planId: String(j.plan_id ?? ''),
      author: String(j.author ?? ''),
      verdict: String(j.verdict ?? ''),
      receipt: String(j.receipt ?? ''),
      ruledAt: t.createdAt,
    };
    // A retrial is tried and filed in one turn, so it is its own audit.
    const signed = turns.audited.filter((x) => sameCase(x, t)).map((x) => x.metadata);
    const a = retrial ? j : (signed.filter((x) => nonEmpty(x.artifact_hash)).at(-1) ?? signed[0]);
    const filedAt = turns.audited.find((x) => x.metadata === a)?.createdAt;
    const resumedFrom = nonEmpty(a?.resumed_from);
    const tokens = (v: unknown) => (typeof v === 'number' ? v : null);
    const trace = {
      handoffs: [
        ...(planTurn ? [{ agent: planTurn.agent, at: planTurn.createdAt, did: 'submitted the plan' }] : []),
        { agent: t.agent, at: t.createdAt, did: retrial ? 'tried it again' : `ruled ${base.verdict}` },
        ...(filedAt ? [{ agent: AGENTS.auditor, at: filedAt, did: 'filed the case' }] : []),
      ],
      complete: !!planTurn && !!nonEmpty(a?.artifact_hash),
      resumedFrom,
      tookMs:
        planTurn && filedAt && !resumedFrom && firstRuling.get(base.planId) === t
          ? Date.parse(filedAt) - Date.parse(planTurn.createdAt)
          : null,
      tokensRead: tokens(j.tokens_sent),
      tokensWhole: tokens(j.tokens_if_stuffed),
      was: retrial ? { verdict: String(j.was ?? ''), because: strings(j.because) } : null,
    };
    let filed: CaseFile | null = null;
    const end = (outcome: Outcome, findings: string[]): CaseAudit => ({
      ...base,
      ...trace,
      outcome,
      findings,
      file: filed,
    });
    if (!a) return end('cannot-check', ['the auditor left no turn for this ruling']);
    const hash = nonEmpty(a.artifact_hash);
    if (!hash) return end('cannot-check', ['the auditor could not store its case file']);
    const got = await getArtifact(meko, {
      datapackId,
      agent: AGENTS.auditor,
      conversation: t.conversationId,
      hash,
    });
    if (got.text === null)
      return end(got.gone ? 'cannot-check' : 'does-not-add-up', [`its case file: ${got.problem}`]);
    const { file, problem } = parseCaseFile(got.text);
    if (!file) return end('cannot-check', [`its case file: ${problem}`]);
    filed = file;

    const wrong: string[] = [];
    const moved: string[] = [];
    const notes: string[] = [];
    for (const [name, traced, filed] of [
      ['plan', j.plan_id, file.plan_id],
      ['author', j.author, file.author],
      ['verdict', j.verdict, file.verdict],
      ['receipt', j.receipt, file.receipt],
      ['record version', j.record_version, file.record_version],
      ['decisions read', strings(j.decision_ids).join(', '), file.record.map((d) => d.id).join(', ')],
    ] as const)
      if (traced !== filed)
        wrong.push(`the judge's trace gives the ${name} as ${String(traced)}, the case file as ${filed}`);

    if (typeof a.judge_turn === 'string' && a.judge_turn !== turnHash(t))
      wrong.push("the judge's turn is not the one the auditor signed for");
    if (!t.reasoning.includes(file.sentence))
      wrong.push('the reasoning on the trace does not give the reason the case file gives');

    const version = byHash.get(file.record_version);
    if (!version) wrong.push('the version of the record it names cannot be read');
    for (const d of file.record) {
      const said = decisionOf(d);
      const then = version?.decisions.find((x) => x.id === d.id);
      if (version && (!then || !sameDecision(then, said)))
        wrong.push(`decision ${d.id} is not what the record said when it was ruled on`);
      const today = head?.decisions.find((x) => x.id === d.id);
      const changed = !today || !sameDecision(today, said);
      if (changed)
        moved.push(
          today?.until && !said.until
            ? `decision ${d.id} has ended (${today.until})`
            : `decision ${d.id} has changed or left the record`,
        );
      if (!d.memory_id) continue;
      const m = await memory(d.memory_id);
      if (!m) wrong.push(`the memory of decision ${d.id} is gone`);
      else if (m.agent_id !== AGENTS.clerk)
        wrong.push(`the memory of decision ${d.id} was written by ${String(m.agent_id)}, not the clerk`);
      else {
        const says = String(m.memory);
        const current = d.memory_id === head?.memoryIds.get(d.id) ? today : null;
        if (saysItsDecision(says, current, said)) continue;
        // The clerk updates memories before it files the version that says so.
        if (current && endedOnlyInMemory(says, current)) unfinished.add(d.id);
        else wrong.push(`the memory of decision ${d.id} does not say what the record says`);
      }
    }
    const rulingId = nonEmpty(a.ruling_memory_id);
    if (rulingId) {
      const text = a.promoted ? promoted.get(rulingId) : nonEmpty((await memory(rulingId))?.memory);
      if (text === undefined || text === null) {
        notes.push('its ruling is not among the memories Meko returned');
        if (a.promoted && complete)
          lost.add(`the ruling ${file.receipt} was promoted, but is not in shared knowledge any more`);
      } else if (text !== `[ruling ${file.receipt} ${file.verdict}] ${file.sentence}`)
        wrong.push('the shared memory of the ruling does not say what the case file says');
    }
    wrong.push(...(await tryAgain(file)).problems);
    if (wrong.length) return end('does-not-add-up', wrong);
    return end(moved.length ? 'record-changed' : 'reproduced', [...moved, ...notes]);
  });

  const ruled = new Set(cases.map((c) => c.planId));
  const unruled = new Set(
    turns.plans.map((t) => String(t.metadata.plan_id ?? '')).filter((p) => !ruled.has(p)),
  );
  for (const p of unruled) problems.push(`plan ${p} was submitted but never ruled on`);
  for (const a of turns.audited)
    if (!turns.judged.some((t) => sameCase(a, t)))
      problems.push(
        `the auditor filed ${String(a.metadata.receipt)} for plan ${String(a.metadata.plan_id)}, but the judge's turn for it is gone`,
      );
  problems.push(...lost);
  for (const id of unfinished)
    problems.push(
      `a change that ends decision ${id} was started but never finished: make the same change again`,
    );
  const audited = new Set(
    [...turns.audited, ...turns.judged].map((t) => nonEmpty(t.metadata.ruling_memory_id)),
  );
  for (const [id, text] of promoted) {
    const tag = /^\[ruling (pc_[0-9a-f]+)/.exec(text);
    if (tag && !audited.has(id))
      problems.push(`the shared ruling ${tag[1]} has no audit behind it: nobody can say how it was made`);
  }
  return {
    record: head && { hash: head.hash, number: head.number, decisions: head.decisions.length },
    cases,
    problems,
  };
}

export interface DocketTotals {
  rulings: number;
  /** Rulings whose every handoff left its turn. */
  complete: number;
  resumed: number;
  tokensRead: number;
  tokensWhole: number;
  medianMs: number | null;
  slowestMs: number | null;
}

/** What the rulings on a datapack cost, from their trace alone. No model is called, so there is no model bill to add. */
export function docketTotals(a: Pick<DocketAudit, 'cases'>): DocketTotals {
  const took = a.cases.flatMap((c) => (c.tookMs === null ? [] : [c.tookMs])).sort((x, y) => x - y);
  const sum = (f: (c: CaseAudit) => number | null) => a.cases.reduce((n, c) => n + (f(c) ?? 0), 0);
  return {
    rulings: a.cases.length,
    complete: a.cases.filter((c) => c.complete).length,
    resumed: a.cases.filter((c) => c.resumedFrom).length,
    tokensRead: sum((c) => c.tokensRead),
    tokensWhole: sum((c) => c.tokensWhole),
    medianMs: took[Math.floor(took.length / 2)] ?? null,
    slowestMs: took.at(-1) ?? null,
  };
}
