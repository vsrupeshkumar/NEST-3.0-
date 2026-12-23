/**
 * Finish the checks that died partway: a hook that ran out of time, a killed
 * process, a Meko that stopped answering.
 *
 * Everything needed is in the trace, so any process can do it, later, without
 * the plan or the agent that wrote it. A check goes on from the last step that
 * was done. A plan nobody ruled on is ruled on now, on the record as it stands.
 * A ruling the auditor never filed is not made again: it is put together from
 * the version of the record the judge named, must come to the judge's receipt,
 * and is then filed.
 */
import type { PlanVerdict } from '../core/planCheck';
import { planEvidenceFrom } from '../core/planCheck';
import { fileRuling, type LastStep } from './auditor';
import { tryPlan } from './caseFile';
import { recordVersions, type RecordOnFile } from './clerk';
import type { MekoTools } from './client';
import { isAgentName, planIn, runMekoCourt, rulingSentence } from './court';
import { AGENTS, memoriesOn, nonEmpty, strings, writtenBy, type Memories, type SavedTurn } from './desk';
import { readCourtTurns, sameCase, type CourtTurns } from './docket';
import { openRecord, type GateOptions } from './gate';
import { TENANT, byCodePoint, evidenceOf } from './record';

export interface Resumed {
  planId: string;
  author: string;
  /** The last step that had been done. */
  from: LastStep;
  /** Null when it could not be finished. */
  verdict: PlanVerdict | null;
  receipt: string | null;
  sentence: string;
  problem: string | null;
}

/** A check younger than this may still be running. The hook gives up after 20 seconds. */
const IDLE_MS = 120_000;

/** The checks whose trace stops before the auditor filed the case, oldest first. */
export function unfinished(turns: CourtTurns): Array<{ from: LastStep; turn: SavedTurn }> {
  const planOf = (t: SavedTurn) => String(t.metadata.plan_id ?? '');
  // By plan id within a millisecond, so that every process takes them in the same order.
  const key = (t: SavedTurn) => `${t.createdAt} ${planOf(t)}`;
  const ruled = new Set(turns.judged.map(planOf));
  return [
    ...turns.plans.filter((t) => !ruled.has(planOf(t))).map((turn) => ({ from: 'submitted' as const, turn })),
    ...turns.judged
      .filter(
        (t) =>
          t.metadata.kind === 'plan_check' &&
          !turns.audited.some((a) => sameCase(a, t) && nonEmpty(a.metadata.artifact_hash)),
      )
      .map((turn) => ({ from: 'ruled' as const, turn })),
  ].sort((a, b) => byCodePoint(key(a.turn), key(b.turn)));
}

/**
 * Finishes every check that died. `waiting` is told how many are too young to touch, since the
 * process that started them may still be running.
 */
export async function resumeChecks(
  o: GateOptions,
  opts: { idleMs?: number; waiting?: (n: number) => void } = {},
): Promise<Resumed[]> {
  const { datapackId, record } = await openRecord(o);
  const turns = await readCourtTurns(o.meko, datapackId);
  const before = Date.now() - (opts.idleMs ?? IDLE_MS);
  const all = unfinished(turns);
  const open = all.filter((u) => !(Date.parse(u.turn.createdAt) > before));
  opts.waiting?.(all.length - open.length);
  if (open.length === 0) return [];
  const { versions } = await recordVersions(o.meko, datapackId);
  const out: Resumed[] = [];
  // One at a time: two plans stopped for the same reason share one ruling.
  for (const { from, turn } of open) {
    const base = {
      planId: String(turn.metadata.plan_id ?? ''),
      author: from === 'submitted' ? turn.agent : String(turn.metadata.author ?? ''),
      from,
    };
    const done =
      from === 'submitted'
        ? await ruleNow(o, turn, record, base)
        : await fileNow(o, datapackId, turn, turns, versions, record.hash, base);
    out.push(
      typeof done === 'string'
        ? { ...base, verdict: null, receipt: null, sentence: '', problem: done }
        : { ...base, ...done, problem: null },
    );
  }
  return out;
}

type Case = Pick<Resumed, 'planId' | 'author'>;
type Done = Pick<Resumed, 'verdict' | 'receipt' | 'sentence'>;

/** The plan in an author's turn, or why it cannot be used. */
async function planFrom(turn: SavedTurn | undefined, author: string, at: string) {
  const text = turn && planIn(turn.output);
  if (!text) return 'the plan is not in the trace';
  const evidence = await planEvidenceFrom(TENANT, author, text, at);
  const digest = nonEmpty(turn.metadata.digest);
  return digest && digest !== evidence.contentDigest
    ? 'the plan in the trace is not the one that was submitted'
    : evidence;
}

const vocabularyOf = (t: SavedTurn): 'team' | 'science' =>
  t.metadata.vocabulary === 'science' ? 'science' : 'team';

async function ruleNow(
  o: GateOptions,
  turn: SavedTurn,
  record: RecordOnFile,
  c: Case,
): Promise<Done | string> {
  const now = o.now ?? new Date();
  // A turn is only as good as who wrote it, and one bad one must not hold up the rest.
  if (!isAgentName(c.author)) return 'it was not submitted by a coding agent';
  const plan = await planFrom(turn, c.author, now.toISOString());
  if (typeof plan === 'string') return plan;
  const run = await runMekoCourt({
    meko: o.meko,
    datapackName: o.datapack,
    decisions: record.decisions,
    onFile: record,
    plans: [
      {
        id: c.planId,
        author: c.author,
        text: plan.extractedText,
        injectionFlags: strings(turn.metadata.injection_flags),
      },
    ],
    now,
    vocabulary: vocabularyOf(turn),
    backstop: true,
    resumed: true,
  });
  const d = run.decisions[0]!;
  return { verdict: d.verdict, receipt: d.receipt, sentence: rulingSentence(d) };
}

async function fileNow(
  o: GateOptions,
  datapackId: string,
  judged: SavedTurn,
  turns: CourtTurns,
  versions: RecordOnFile[],
  head: string,
  c: Case,
): Promise<Done | string> {
  const j = judged.metadata;
  const version = versions.find((v) => v.hash === j.record_version);
  if (!version) return 'the version of the record it was ruled on cannot be read';
  // Turns from before 0.17 do not say the day ruled for; the receipt still has to match.
  const now = new Date(nonEmpty(j.as_of) ?? judged.createdAt);
  const submitted = turns.plans.find((t) => t.metadata.plan_id === c.planId && t.agent === c.author);
  const plan = await planFrom(submitted, c.author, now.toISOString());
  if (typeof plan === 'string') return plan;
  const ids = new Set(strings(j.decision_ids));
  const read = version.decisions
    .filter((d) => ids.has(d.id))
    .map((decision) => ({ decision, memoryId: version.memoryIds.get(decision.id) ?? null }));
  const vocabulary = vocabularyOf(judged);
  const trial = await tryPlan({
    plan,
    record: await Promise.all(read.map((r) => evidenceOf(r.decision))),
    now,
    vocabulary,
  });
  const sentence = rulingSentence(trial.result);
  if (
    trial.receipt !== j.receipt ||
    trial.result.verdict !== j.verdict ||
    !judged.reasoning.includes(sentence)
  )
    return `the trace gives ${String(j.verdict)} (${String(j.receipt)}), but the case comes to ${trial.result.verdict} (${trial.receipt})`;

  const { verdict } = trial.result;
  const conflict = verdict === 'STOP' || verdict === 'REVIEW';
  // A ruling on an old version is filed for the record, never told to other agents as if it held.
  const remember = version.hash === head;
  const prior =
    remember && conflict
      ? await rulingInMemory(o.meko, datapackId, nonEmpty(j.repeat_of) ?? trial.receipt)
      : null;
  await fileRuling(o.meko, datapackId, {
    ...c,
    plan,
    injectionFlags: strings(j.injection_flags),
    read,
    trial,
    sentence,
    recordVersion: version.hash,
    now,
    vocabulary,
    judgeTurn: judged,
    prior,
    remember,
    resumedFrom: 'ruled',
  });
  return { verdict, receipt: trial.receipt, sentence };
}

/** The auditor's memory of a ruling: the one this check repeats, or the one it saved before it died. */
async function rulingInMemory(meko: MekoTools, datapackId: string, receipt: string) {
  const find = (m: Memories) => writtenBy(m, AGENTS.auditor, `[ruling ${receipt} `);
  const shared = find(await memoriesOn(meko, datapackId, true));
  if (shared) return { receipt, memoryId: shared, source: 'knowledge_base' as const };
  const own = find(await memoriesOn(meko, datapackId, false));
  return own ? { receipt, memoryId: own, source: 'memory' as const } : null;
}
