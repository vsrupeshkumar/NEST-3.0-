/**
 * The clerk: keeps the record in Meko so that Meko alone is enough.
 *
 * Each decision is a memory, which is how the judge and every other agent on
 * the datapack finds it. The manifest, an artifact named by its content, says
 * word for word what the record is, and each version of it names the version
 * before: a chain that shows what the record said on any past day and who has
 * been changing it since. The clerk's own turns point to every version.
 *
 * A change touches only what changed. A decision that is new is added, one that
 * was ended or reworded has its memory updated so an agent reading the memory
 * alone is not misled, and one that left the record is marked so. Nothing is
 * deleted.
 */
import { z } from 'zod';
import { MekoError, type MekoTools } from './client';
import {
  AGENTS,
  firstId,
  getArtifact,
  memoriesOn,
  openConversation,
  putArtifact,
  readTurns,
  saveTurn,
  writtenBy,
  type SavedTurn,
} from './desk';
import {
  byCodePoint,
  decisionMemoryText,
  safeDecision,
  sameDecision,
  tidyDecision,
  type DecisionOnRecord,
} from './record';

const MANIFEST_FORMAT = 2;

const manifestSchema = z.object({
  kind: z.literal('contextcourt-record'),
  format: z.literal(MANIFEST_FORMAT),
  datapack_id: z.string(),
  number: z.number().int().positive(),
  /** The hash of the version before this one. */
  previous: z.string().nullable(),
  filed_at: z.string(),
  decisions: z.array(
    z.object({
      id: z.string().min(1),
      text: z.string(),
      source: z.enum(['confluence', 'jira', 'manual']),
      stale: z.boolean().optional(),
      restricted: z.boolean().optional(),
      from: z.string().optional(),
      until: z.string().optional(),
      cite: z.string().optional(),
      memory_id: z.string().nullable(),
    }),
  ),
});
type Manifest = z.infer<typeof manifestSchema>;

export interface RecordOnFile {
  /** SHA-256 of the manifest: names this exact version of the record. */
  hash: string;
  /** 1 for the first record filed on the datapack, and one more for each change. */
  number: number;
  previous: string | null;
  filedAt: string;
  decisions: DecisionOnRecord[];
  /** The Meko memory each decision is found by. */
  memoryIds: Map<string, string>;
}

export interface Filed extends RecordOnFile {
  alreadyOnFile: boolean;
  /** Decision ids new to the record, changed on it, and no longer on it. */
  added: string[];
  changed: string[];
  removed: string[];
}

const RECORD_CONVERSATION = { agent: AGENTS.clerk, key: 'record', title: 'ContextCourt record' };

export const openRecordConversation = (meko: MekoTools, datapackId: string): Promise<string> =>
  openConversation(meko, { datapackId, ...RECORD_CONVERSATION });

interface VersionTurn {
  hash: string;
  number: number;
}

/** The versions the clerk's turns name, oldest first. */
const versionsNamed = (turns: SavedTurn[]): VersionTurn[] =>
  turns.flatMap(({ metadata: m }) =>
    m.kind === 'record' && typeof m.manifest === 'string' && typeof m.number === 'number'
      ? [{ hash: m.manifest, number: m.number }]
      : [],
  );

const newest = (versions: VersionTurn[]): VersionTurn | null =>
  versions.reduce<VersionTurn | null>((best, v) => (!best || v.number >= best.number ? v : best), null);

type Opened = { record: RecordOnFile; problem: null } | { record: null; problem: string };

async function openManifest(
  meko: MekoTools,
  a: { datapackId: string; conversation: string; hash: string },
): Promise<Opened> {
  const file = await getArtifact(meko, { ...a, agent: AGENTS.clerk });
  if (file.text === null) return { record: null, problem: file.problem };
  let m: Manifest;
  try {
    m = manifestSchema.parse(JSON.parse(file.text));
  } catch {
    return { record: null, problem: 'it is not a record manifest' };
  }
  if (m.datapack_id !== a.datapackId)
    return { record: null, problem: `it was filed for another datapack (${m.datapack_id})` };
  return {
    record: {
      hash: a.hash,
      number: m.number,
      previous: m.previous,
      filedAt: m.filed_at,
      decisions: m.decisions.map(({ memory_id: _, ...d }) => tidyDecision(d)),
      memoryIds: new Map(m.decisions.flatMap((d) => (d.memory_id ? [[d.id, d.memory_id]] : []))),
    },
    problem: null,
  };
}

/** The record as it now stands on the datapack, or the version named. Null when none was ever filed. */
export async function readRecord(
  meko: MekoTools,
  datapackId: string,
  hash?: string,
): Promise<RecordOnFile | null> {
  const conversation = await openRecordConversation(meko, datapackId);
  return readFrom(meko, datapackId, conversation, hash);
}

async function readFrom(
  meko: MekoTools,
  datapackId: string,
  conversation: string,
  hash?: string,
): Promise<RecordOnFile | null> {
  const wanted =
    hash ??
    newest(versionsNamed(await readTurns(meko, { datapackId, agent: AGENTS.clerk, conversation })))?.hash;
  if (!wanted) return null;
  const { record, problem } = await openManifest(meko, { datapackId, conversation, hash: wanted });
  if (!record)
    throw new MekoError(
      `The record's manifest ${wanted.slice(0, 12)} cannot be used: ${problem}.`,
      'record_unreadable',
    );
  return record;
}

/**
 * Every version of the record, newest first, and everything wrong with the
 * chain: a version that is gone or was changed, one that does not name the
 * version before it, or two that both follow the same one.
 */
export async function recordVersions(
  meko: MekoTools,
  datapackId: string,
  conversation?: string,
): Promise<{ versions: RecordOnFile[]; problems: string[] }> {
  const conv = conversation ?? (await openRecordConversation(meko, datapackId));
  const named = versionsNamed(
    await readTurns(meko, { datapackId, agent: AGENTS.clerk, conversation: conv }),
  ).sort((a, b) => b.number - a.number);
  const versions: RecordOnFile[] = [];
  const problems: string[] = [];
  const seen = new Map<number, string>();
  for (const v of named) {
    const twin = seen.get(v.number);
    if (twin === v.hash) continue;
    if (twin)
      problems.push(
        `two different versions are numbered ${v.number} (${twin.slice(0, 12)} and ${v.hash.slice(0, 12)}): two changes were made at once, and only one is in force`,
      );
    seen.set(v.number, v.hash);
    const { record, problem } = await openManifest(meko, { datapackId, conversation: conv, hash: v.hash });
    if (!record) {
      problems.push(`version ${v.number} (${v.hash.slice(0, 12)}): ${problem}`);
      continue;
    }
    if (record.number !== v.number)
      problems.push(`version ${v.number} (${v.hash.slice(0, 12)}) calls itself version ${record.number}`);
    versions.push(record);
  }
  for (const v of versions) {
    const before = seen.get(v.number - 1) ?? null;
    if (v.previous !== before && !(v.number === 1 && v.previous === null))
      problems.push(
        `version ${v.number} says it follows ${v.previous?.slice(0, 12) ?? 'nothing'}, but version ${v.number - 1} is ${before?.slice(0, 12) ?? 'not named by the clerk'}`,
      );
  }
  return { versions, problems };
}

const offTheRecord = (d: DecisionOnRecord, day: string): string =>
  `[off the record since ${day}: decision ${d.id}] ${d.text}`;

export const isOffTheRecord = (memory: string, id: string): boolean =>
  /^\[off the record since \d{4}-\d{2}-\d{2}: decision ([^\]]+)\] /.exec(memory)?.[1] === id;

/** Put this record on file: the same record is left as it is, a changed one becomes the next version. */
export async function putOnRecord(
  meko: MekoTools,
  datapackId: string,
  decisions: readonly DecisionOnRecord[],
  now: Date,
): Promise<Filed> {
  const conversation = await openRecordConversation(meko, datapackId);
  const where = { datapackId, agent: AGENTS.clerk, conversation };
  const wanted = decisions.map(safeDecision).sort((a, b) => byCodePoint(a.id, b.id));
  let current: RecordOnFile | null = null;
  try {
    current = await readFrom(meko, datapackId, conversation);
  } catch (e) {
    // The newest version is gone from the datapack (Meko Cloud's Free plan hides an artifact
    // nobody opened for 30 days), so the record in hand is filed in full.
    if (!(e instanceof MekoError && e.code === 'record_unreadable')) throw e;
  }
  const before = new Map(current?.decisions.map((d) => [d.id, d]));
  const ids = new Set(wanted.map((d) => d.id));
  const added = wanted.filter((d) => !before.has(d.id));
  const changed = wanted.filter((d) => before.has(d.id) && !sameDecision(before.get(d.id)!, d));
  const removed = (current?.decisions ?? []).filter((d) => !ids.has(d.id));
  if (current && added.length + changed.length + removed.length === 0)
    return { ...current, alreadyOnFile: true, added: [], changed: [], removed: [] };

  const memoryIds = new Map(current?.memoryIds);
  const update = async (id: string, text: string): Promise<boolean> => {
    const memoryId = memoryIds.get(id);
    if (!memoryId) return false;
    try {
      await meko.call('memory_update', {
        memory_id: memoryId,
        text,
        datapack_id: datapackId,
        agent_id: AGENTS.clerk,
        conversation_id: conversation,
      });
      return true;
    } catch (e) {
      if (e instanceof MekoError && e.code === 'not_found') return false;
      throw e;
    }
  };
  // A filing that failed halfway may have added some of these already.
  const already = added.length > 0 ? await memoriesOn(meko, datapackId, false) : null;
  const add = async (d: DecisionOnRecord): Promise<void> => {
    const kept = already && writtenBy(already, AGENTS.clerk, decisionMemoryText(d));
    const same = kept && already.texts.get(kept) === decisionMemoryText(d) ? kept : null;
    const id =
      same ??
      firstId(
        await meko.call('memory_add', {
          text: decisionMemoryText(d),
          datapack_id: datapackId,
          agent_id: AGENTS.clerk,
          conversation_id: conversation,
          metadata: JSON.stringify({
            kind: 'decision',
            decision_id: d.id,
            source: d.source,
            stale: !!d.stale,
            restricted: !!d.restricted,
            ...(d.from !== undefined || d.until !== undefined
              ? { from: d.from ?? null, until: d.until ?? null, ...(d.cite ? { cite: d.cite } : {}) }
              : {}),
          }),
        }),
      );
    if (id) memoryIds.set(d.id, id);
    else memoryIds.delete(d.id);
  };
  for (const d of added) await add(d);
  for (const d of changed) if (!(await update(d.id, decisionMemoryText(d)))) await add(d);
  const day = now.toISOString().slice(0, 10);
  for (const d of removed) {
    await update(d.id, offTheRecord(d, day));
    memoryIds.delete(d.id);
  }

  const manifest: Manifest = {
    kind: 'contextcourt-record',
    format: MANIFEST_FORMAT,
    datapack_id: datapackId,
    number: (current?.number ?? 0) + 1,
    previous: current?.hash ?? null,
    filed_at: now.toISOString(),
    decisions: wanted.map((d) => ({ ...d, memory_id: memoryIds.get(d.id) ?? null })),
  };
  // Filed after the memories, so a version exists only once every decision on it can be found.
  const hash = await putArtifact(meko, {
    ...where,
    filename: 'contextcourt-record.json',
    text: JSON.stringify(manifest, null, 2),
  });
  const list = (xs: DecisionOnRecord[]) => xs.map((d) => d.id);
  await saveTurn(meko, where, {
    input: `Put a record of ${wanted.length} decisions on file.`,
    output:
      `Version ${manifest.number} of the record filed (manifest ${hash.slice(0, 12)}): ` +
      `${added.length} added, ${changed.length} changed, ${removed.length} taken off.`,
    reasoning:
      'Each decision is saved word for word, so the judge quotes it exactly. The manifest is filed last, is named by its content and names the version before it, so anyone can see what the record said on any day.',
    plan: [
      ...(added.length ? ['memory_add each new decision'] : []),
      ...(changed.length + removed.length ? ['memory_update each decision that changed'] : []),
      'artifact_put the record manifest',
    ],
    metadata: {
      kind: 'record',
      manifest: hash,
      number: manifest.number,
      previous: manifest.previous,
      decisions: wanted.length,
      added: list(added),
      changed: list(changed),
      removed: list(removed),
    },
    seed: `record:${hash}`,
  });
  return {
    hash,
    number: manifest.number,
    previous: manifest.previous,
    filedAt: manifest.filed_at,
    decisions: wanted,
    memoryIds,
    alreadyOnFile: false,
    added: list(added),
    changed: list(changed),
    removed: list(removed),
  };
}
