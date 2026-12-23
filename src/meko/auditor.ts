/**
 * The auditor's part of a check: make a ruling shared memory, file its case and
 * sign for the judge's turn. The court runs it as it rules, and a check that
 * died is finished with the same code from what Meko holds (resume.ts).
 */
import type { EvidenceRecord, Vocabulary } from '../core/types';
import { buildCaseFile, type CaseFile, type Trial } from './caseFile';
import { MekoError, type Json, type MekoTools } from './client';
import type { PriorRuling, TraceStep } from './court';
import {
  AGENTS,
  firstId,
  openConversation,
  putArtifact,
  saveTurn,
  strings,
  turnHash,
  type SavedTurn,
} from './desk';
import type { DecisionOnRecord } from './record';

/** The last step a check that died had done: the plan was submitted, or the judge had ruled. */
export type LastStep = 'submitted' | 'ruled';

export interface RulingToFile {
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
  /** The judge's turn as Meko keeps it, which the auditor signs for. */
  judgeTurn: SavedTurn | null;
  /** The memory of an earlier ruling that says the same. */
  prior: Pick<PriorRuling, 'memoryId' | 'receipt' | 'source'> | null;
  /** False for a ruling on an old version of the record: it is filed, but other agents are not told it holds. */
  remember: boolean;
  resumedFrom?: LastStep;
}

export interface FiledRuling {
  conversation: string;
  /** Whether a new ruling was sent to memory, whatever Meko answered. */
  remembered: boolean;
  rulingMemoryId: string | null;
  promoted: boolean;
  artifactHash: string | null;
  butFor: CaseFile['but_for'];
  steps: TraceStep[];
}

export async function fileRuling(meko: MekoTools, datapackId: string, r: RulingToFile): Promise<FiledRuling> {
  const { result, receipt } = r.trial;
  const { prior } = r;
  const agent = AGENTS.auditor;
  const steps: TraceStep[] = [];
  const say = (action: string, detail: string) => steps.push({ agent, action, detail });
  const conversation = await openConversation(meko, {
    datapackId,
    agent,
    key: `audit-${r.planId}`,
    title: `Audit ${r.planId}`,
  });
  const base = { datapack_id: datapackId, agent_id: agent, conversation_id: conversation };

  const conflict = result.verdict === 'STOP' || result.verdict === 'REVIEW';
  const remembered = r.remember && conflict && !prior;
  let rulingMemoryId: string | null = null;
  let promoted = false;
  if (remembered) {
    const reply = await meko.call('memory_add', {
      ...base,
      text: `[ruling ${receipt} ${result.verdict}] ${r.sentence}`,
      metadata: JSON.stringify({ kind: 'ruling', receipt, plan_id: r.planId, verdict: result.verdict }),
    });
    rulingMemoryId = firstId(reply);
    say('remembered the ruling (memory_add)', `Receipt ${receipt}.`);
  }
  // A STOP nobody else can find yet: one just saved, or one an earlier run could not share.
  const toShare = rulingMemoryId ?? (prior?.source === 'memory' ? prior.memoryId : null);
  if (r.remember && result.verdict === 'STOP' && toShare) {
    try {
      const pr = (await meko.call('memory_promote', { ...base, memory_ids: [toShare] })) as Json | null;
      promoted = [...strings(pr?.inserted_ids), ...strings(pr?.updated_ids)].includes(toShare);
      if (promoted)
        say(
          "promoted it to the datapack's shared knowledge (memory_promote)",
          "Everyone on the datapack now finds it, not only this account's agents.",
        );
      else
        say(
          'asked Meko to promote it (memory_promote)',
          `Meko did not promote it (not found: ${strings(pr?.not_found_ids).join(', ') || 'none'}). It stays a memory this account's agents find.`,
        );
    } catch (e) {
      if (!(e instanceof MekoError)) throw e;
      say(
        'could not promote it (memory_promote)',
        `Meko answered ${e.code}. It stays a memory this account's agents find.`,
      );
    }
  }

  const caseFile = await buildCaseFile(r);
  let artifactHash: string | null = null;
  try {
    artifactHash = await putArtifact(meko, {
      datapackId,
      agent,
      conversation,
      filename: `${receipt}.json`,
      text: JSON.stringify(caseFile, null, 2),
    });
    say('stored the receipt (artifact_put)', `${receipt}.json`);
  } catch (e) {
    if (!(e instanceof MekoError)) throw e;
    say('could not store the receipt (artifact_put)', `Meko answered ${e.code}.`);
  }

  const same = prior?.receipt === receipt ? prior : null;
  const shared = promoted || same?.source === 'knowledge_base';
  await saveTurn(
    meko,
    { datapackId, agent, conversation },
    {
      input: `Verdict ${result.verdict} on plan ${r.planId}, receipt ${receipt}.`,
      output: prior
        ? 'Already ruled; receipt stored for this plan.'
        : rulingMemoryId
          ? promoted
            ? "Ruling saved and promoted to the datapack's shared knowledge."
            : 'Ruling saved as a memory.'
          : remembered
            ? 'Ruling sent, but Meko returned no memory id.'
            : conflict
              ? 'Filed, not shared: the record has changed since this ruling.'
              : 'Nothing to remember: no conflict.',
      reasoning:
        'Only STOP and REVIEW become rulings; a CLEAR or UNCHECKED plan teaches the next agent nothing. A STOP is promoted so everyone on the datapack finds it.',
      plan: remembered
        ? result.verdict === 'STOP'
          ? ['memory_add the ruling', 'memory_promote it to shared knowledge', 'artifact_put the receipt']
          : ['memory_add the ruling', 'artifact_put the receipt']
        : ['artifact_put the receipt'],
      metadata: {
        kind: 'audit',
        plan_id: r.planId,
        receipt,
        record_version: r.recordVersion,
        judge_turn: r.judgeTurn ? turnHash(r.judgeTurn) : null,
        // A ruling the same receipt already has, saved for this plan or another, or by a run that died.
        ruling_memory_id: rulingMemoryId ?? same?.memoryId ?? null,
        promoted: shared,
        artifact_hash: artifactHash,
        ...(r.resumedFrom ? { resumed_from: r.resumedFrom } : {}),
      },
      // A run that could not store the case file, or share the ruling, may be followed by one that can.
      seed: `audit:${r.planId}:${receipt}:${r.recordVersion.slice(0, 16)}:${artifactHash ? 'filed' : 'unfiled'}:${shared ? 'shared' : 'own'}`,
    },
  );
  return {
    conversation,
    remembered,
    rulingMemoryId,
    promoted,
    artifactHash,
    butFor: caseFile.but_for,
    steps,
  };
}
