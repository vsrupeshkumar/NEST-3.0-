/**
 * The retrial: change a decision, and find every past ruling that no longer
 * holds, before or as the change is made.
 *
 * With `record: false` it only looks: the flips a change would cause, and
 * nothing written. With `record: true` the clerk files the new version of the
 * record, and the auditor files a new case for each ruling that flipped. A STOP
 * already promoted to shared knowledge cannot be taken back in Meko, so when it
 * no longer stands a recall notice is promoted beside it.
 */
import type { PlanVerdict } from '../core/planCheck';
import { planEvidenceFrom } from '../core/planCheck';
import { buildCaseFile, parseCaseFile, type CaseFile } from './caseFile';
import { putOnRecord, recordVersions, type RecordOnFile } from './clerk';
import { MekoError, mayPassLater, type Json, type MekoTools } from './client';
import { rulingSentence } from './court';
import {
  AGENTS,
  asJson,
  firstId,
  getArtifact,
  memoriesOn,
  nonEmpty,
  openConversation,
  putArtifact,
  saveTurn,
  strings,
  writtenBy,
  type Memories,
} from './desk';
import { each, readCourtTurns, sameCase } from './docket';
import {
  TENANT,
  amendRecord,
  firstDay,
  safeDecision,
  sameDecision,
  type Amendment,
  type DecisionOnRecord,
} from './record';
import { impactOf, type Impact } from './impact';
import { changedIds, retryCase, type Retried } from './retry';

export interface PastCase {
  file: CaseFile;
  /** Set when its ruling is in the datapack's shared knowledge. */
  promoted: boolean;
}

/** The latest case of every plan ever ruled on, read from Meko. */
export async function readCases(meko: MekoTools, datapackId: string): Promise<PastCase[]> {
  return (await readDocketCases(meko, datapackId)).cases;
}

async function readDocketCases(meko: MekoTools, datapackId: string) {
  const turns = await readCourtTurns(meko, datapackId);
  const latest = new Map<
    string,
    { hash: string | null; promoted: boolean; conversation: string; at: string }
  >();
  const filed = [...turns.audited, ...turns.judged.filter((t) => t.metadata.kind === 'retrial')];
  const promotedReceipts = new Set(
    filed.filter((t) => t.metadata.promoted === true).map((t) => String(t.metadata.receipt)),
  );
  for (const t of filed) {
    const plan = nonEmpty(t.metadata.plan_id);
    const hash = nonEmpty(t.metadata.artifact_hash);
    if (!plan) continue;
    // By when it was ruled, not filed: a check that died can be filed after a newer ruling.
    const ruling =
      t.metadata.kind === 'audit' &&
      turns.judged.find((j) => j.metadata.kind === 'plan_check' && sameCase(t, j));
    const at = ruling ? ruling.createdAt : t.createdAt;
    if ((latest.get(plan)?.at ?? '') <= at)
      latest.set(plan, {
        hash,
        promoted: promotedReceipts.has(String(t.metadata.receipt)),
        conversation: t.conversationId,
        at,
      });
  }
  const read = await each([...latest.values()], async (l): Promise<PastCase | null> => {
    if (l.hash === null) return null;
    const got = await getArtifact(meko, { datapackId, agent: AGENTS.auditor, ...l, hash: l.hash });
    const file = got.text === null ? null : parseCaseFile(got.text).file;
    return file && { file, promoted: l.promoted };
  });
  const cases = read.filter((c) => c !== null);
  return { cases, unreadable: read.length - cases.length, recordConversation: turns.recordConversation };
}

export interface Flip {
  planId: string;
  author: string;
  plan: string;
  from: PlanVerdict;
  to: PlanVerdict;
  oldReceipt: string;
  receipt: string;
  /** Why it is ruled that way now, in plain words. */
  sentence: string;
  /** The changed decisions the flip is due to. */
  because: string[];
  /** Whether the old ruling read any of them. False: it passed because they were not there. */
  readIt: boolean;
}

export interface Retrial {
  before: Pick<RecordOnFile, 'hash' | 'number'>;
  /** Null for a preview. */
  after: Pick<RecordOnFile, 'hash' | 'number'> | null;
  /** The decision ids this change touches. */
  changed: string[];
  tried: number;
  flips: Flip[];
  /** Every past case, with what the change does to it: a flip, the same verdict for another reason, or nothing. */
  impact: Impact[];
  /** Flips that searching what each ruling read would have found. */
  foundByLookup: number;
  /** Rulings that could not be tried again because their case file is gone or old. */
  unreadable: number;
}

/** Whether the record already says what this change asks for, so a change that failed halfway can be finished. */
function alreadyMade(record: readonly DecisionOnRecord[], change: Amendment, at: string): boolean {
  const over = (d: DecisionOnRecord) => !!d.until && firstDay(d.until) <= at.slice(0, 10);
  if (change.kind === 'add') {
    const want = safeDecision(change.decision);
    return record.some((d) => sameDecision(d, want));
  }
  const ended = record.some((d) => d.id === change.id && over(d));
  if (change.kind === 'withdraw') return ended;
  const base = change.id.replace(/\.v\d+$/, '');
  const { text } = safeDecision({ id: base, text: change.text, source: 'manual' });
  return ended && record.some((d) => !over(d) && d.id.startsWith(`${base}.v`) && d.text === text);
}

/** Makes one change, or none (null), and tries every past plan again on the record as it then stands. */
export async function changeRecord(
  meko: MekoTools,
  datapackId: string,
  change: Amendment | null,
  opts: { now?: Date; record: boolean },
): Promise<Retrial> {
  const now = opts.now ?? new Date();
  const { cases, unreadable, recordConversation } = await readDocketCases(meko, datapackId);
  const versions = recordConversation
    ? (await recordVersions(meko, datapackId, recordConversation)).versions
    : [];
  const head = versions[0];
  if (!head) throw new MekoError('This datapack holds no record to change.', 'no_record');
  const next =
    !change || alreadyMade(head.decisions, change, now.toISOString())
      ? head.decisions
      : amendRecord(
          head.decisions,
          change.kind === 'add' ? { ...change, decision: safeDecision(change.decision) } : change,
          now,
        ).map(safeDecision);
  const byHash = new Map(versions.map((v) => [v.hash, v]));

  const impact: Impact[] = [];
  const flips: Array<{ flip: Flip; retried: Retried; past: PastCase }> = [];
  for (const past of cases) {
    const { file } = past;
    // Everything that changed since that ruling, not only this change.
    const changed = changedIds((byHash.get(file.record_version) ?? head).decisions, next);
    const retried = await retryCase(file, changed, next, now);
    impact.push(impactOf(file, retried));
    if (retried.verdict === file.verdict) continue;
    const read = new Set(file.record.map((d) => d.id));
    flips.push({
      past,
      retried,
      flip: {
        planId: file.plan_id,
        author: file.author,
        plan: file.plan,
        from: file.verdict,
        to: retried.verdict,
        oldReceipt: file.receipt,
        receipt: retried.receipt,
        sentence: rulingSentence(retried.result),
        because: retried.because,
        readIt: retried.because.some((id) => read.has(id)),
      },
    });
  }
  let after: Retrial['after'] = null;
  if (opts.record) {
    const filed = await putOnRecord(meko, datapackId, next, now);
    after = { hash: filed.hash, number: filed.number };
    if (flips.length > 0) {
      const saved = {
        shared: await memoriesOn(meko, datapackId, true),
        own: await memoriesOn(meko, datapackId, false),
      };
      for (const f of flips) await fileRetrial(meko, datapackId, f, filed, now, saved);
    }
  }
  return {
    before: { hash: head.hash, number: head.number },
    after,
    changed: [...changedIds(head.decisions, next)],
    tried: cases.length,
    flips: flips.map((f) => f.flip),
    impact,
    foundByLookup: flips.filter((f) => f.flip.readIt).length,
    unreadable,
  };
}

/** The auditor files the new case, and tells the shared memory what now holds. */
async function fileRetrial(
  meko: MekoTools,
  datapackId: string,
  { flip, retried, past }: { flip: Flip; retried: Retried; past: PastCase },
  record: RecordOnFile,
  now: Date,
  /** What Meko already holds, so finishing a change that failed halfway stores nothing twice. */
  saved: { shared: Memories; own: Memories },
): Promise<void> {
  const { file } = past;
  const conversation = await openConversation(meko, {
    datapackId,
    agent: AGENTS.auditor,
    key: `audit-${flip.planId}`,
    title: `Audit ${flip.planId}`,
  });
  const where = { datapackId, agent: AGENTS.auditor, conversation };
  const caseFile = await buildCaseFile({
    planId: flip.planId,
    author: flip.author,
    plan: await planEvidenceFrom(TENANT, flip.author, file.plan, now.toISOString()),
    injectionFlags: file.injection_flags,
    read: retried.record.map((decision) => ({
      decision,
      memoryId: record.memoryIds.get(decision.id) ?? null,
    })),
    trial: { result: retried.result, receipt: flip.receipt },
    sentence: flip.sentence,
    recordVersion: record.hash,
    now,
    vocabulary: file.vocabulary,
  });
  const hash = await putArtifact(meko, {
    ...where,
    filename: `${flip.receipt}.json`,
    text: JSON.stringify(caseFile, null, 2),
  });

  const remember = async (text: string, metadata: Json, share: boolean) => {
    const base = { datapack_id: datapackId, agent_id: AGENTS.auditor, conversation_id: conversation };
    // A notice also names the day, so it is the same notice when its tag is the same.
    const tag = text.startsWith('[ruling ') ? text : text.slice(0, text.indexOf(']') + 1);
    const shared = writtenBy(saved.shared, AGENTS.auditor, tag);
    if (shared) return { id: shared, promoted: true };
    const id =
      writtenBy(saved.own, AGENTS.auditor, tag) ??
      firstId(await meko.call('memory_add', { ...base, text, metadata: JSON.stringify(metadata) }));
    if (!id || !share) return { id, promoted: false };
    try {
      const reply = asJson(await meko.call('memory_promote', { ...base, memory_ids: [id] }));
      return {
        id,
        promoted: [...strings(reply.inserted_ids), ...strings(reply.updated_ids)].includes(id),
      };
    } catch (e) {
      // Only an owner or maintainer may promote; the memory is still there for this account's agents.
      if (e instanceof MekoError && !mayPassLater(e)) return { id, promoted: false };
      throw e;
    }
  };
  const ruling =
    flip.to === 'STOP' || flip.to === 'REVIEW'
      ? await remember(
          `[ruling ${flip.receipt} ${flip.to}] ${flip.sentence}`,
          { kind: 'ruling', receipt: flip.receipt, plan_id: flip.planId, verdict: flip.to },
          flip.to === 'STOP',
        )
      : { id: null, promoted: false };
  if (flip.from === 'STOP' || flip.from === 'REVIEW')
    await remember(
      `[recall ${flip.oldReceipt} v${record.number}] The ${flip.from} ruling ${flip.oldReceipt} no longer stands: ` +
        `${flip.because.join(', ') || 'the record'} changed on ${now.toISOString().slice(0, 10)}. The plan is now ${flip.to}.`,
      { kind: 'recall', receipt: flip.oldReceipt, plan_id: flip.planId },
      past.promoted,
    );
  // Shared knowledge may still say that this ruling no longer stands.
  const gone = `[recall ${flip.receipt} `;
  if ([saved.shared, saved.own].some((m) => writtenBy(m, AGENTS.auditor, gone)))
    await remember(
      `[reinstated ${flip.receipt} v${record.number}] The ${flip.to} ruling ${flip.receipt} stands again since ${now.toISOString().slice(0, 10)}.`,
      { kind: 'reinstated', receipt: flip.receipt, plan_id: flip.planId },
      ruling.promoted,
    );
  await saveTurn(meko, where, {
    input: `The record changed. Try plan ${flip.planId} again.`,
    output: `${flip.from} is now ${flip.to}, receipt ${flip.receipt}.`,
    reasoning:
      `${flip.because.join(', ') || 'The record'} changed. ` +
      (flip.readIt
        ? 'The old ruling had read it.'
        : 'The old ruling never read it, because it was not there to read.') +
      ` ${flip.sentence}`,
    plan: ['try the case again on what it read and what changed', 'artifact_put the new case file'],
    metadata: {
      kind: 'retrial',
      plan_id: flip.planId,
      author: flip.author,
      verdict: flip.to,
      receipt: flip.receipt,
      was: flip.from,
      supersedes: flip.oldReceipt,
      because: flip.because,
      record_version: record.hash,
      decision_ids: caseFile.record.map((d) => d.id),
      artifact_hash: hash,
      ruling_memory_id: ruling.id,
      promoted: ruling.promoted,
    },
    // The same record can flip a plan more than once, when a decision starts and later ends by its dates.
    seed: `retrial:${flip.planId}:${record.hash}:${flip.oldReceipt}:${flip.receipt}:${now.toISOString().slice(0, 10)}`,
  });
}
