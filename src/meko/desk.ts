/**
 * The court's desk on Meko: the few calls every agent of the court makes, in
 * one place. Finding or making the datapack, opening a conversation by its
 * fixed key, saving a seeded turn, and filing or fetching an artifact by the
 * hash of its bytes.
 */
import { createHash } from 'node:crypto';
import { MekoError, type Json, type MekoTools } from './client';

export const AGENTS = {
  clerk: 'contextcourt-clerk',
  judge: 'contextcourt-judge',
  auditor: 'contextcourt-auditor',
} as const;

export const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
const base64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64');

/**
 * Meko wants a conversation_id on almost every tool, the datapack tools included,
 * which run before any conversation can exist. A fixed id stands in there, as
 * Meko's own CLI does; Meko uses it only to file the call's trace.
 */
export const SERVICE_CONVERSATION = sha256('contextcourt-service').slice(0, 32);

export const nonEmpty = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
export const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
export const asJson = (v: unknown): Json =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};

/** The id of the first memory in a memory_add reply. */
export const firstId = (reply: unknown): string | null => {
  const results = asJson(reply).results;
  return Array.isArray(results) ? nonEmpty(asJson(results[0]).id) : null;
};

/** The id of the datapack with exactly this name, or null. Only lists: it never makes one. */
export async function findDatapack(meko: MekoTools, name: string): Promise<string | null> {
  const reply = await meko.call('datapack_list', { conversation_id: SERVICE_CONVERSATION, query: name });
  const rows = (
    Array.isArray(reply)
      ? reply
      : Array.isArray(asJson(reply).datapacks)
        ? (asJson(reply).datapacks as unknown[])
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
  const existing = await findDatapack(meko, name);
  if (existing) return { id: existing, created: false };
  try {
    const reply = asJson(await meko.call('datapack_create', { name, conversation_id: SERVICE_CONVERSATION }));
    const d = asJson(reply.datapack ?? reply);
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
      const id = await findDatapack(meko, name);
      if (id) return { id, created: false };
    }
    throw e;
  }
}

/** Opens an agent's conversation by its key, or reconnects it: session_id is Meko's dedup key. */
export async function openConversation(
  meko: MekoTools,
  a: { datapackId: string; agent: string; key: string; title: string },
): Promise<string> {
  const reply = asJson(
    await meko.call('conversation_create', {
      agent_id: a.agent,
      datapack_id: a.datapackId,
      // Scoped to the datapack, so another datapack's run never reconnects it.
      session_id: `contextcourt:${a.datapackId}:${a.key}`,
      title: a.title,
    }),
  );
  const id = nonEmpty(reply.id) ?? nonEmpty(reply.conversation_id);
  if (!id) throw new MekoError('conversation_create returned no id', 'bad_reply');
  return id;
}

export interface Turn {
  input: string;
  output: string;
  reasoning: string;
  /** Meko takes a turn's plan as an array of action strings. */
  plan: string[];
  metadata: Json;
  /** Makes the turn's message id deterministic, so a re-run does not store it twice. */
  seed: string;
}

export const saveTurn = (
  meko: MekoTools,
  a: { datapackId: string; agent: string; conversation: string },
  t: Turn,
): Promise<unknown> =>
  meko.call('conversation_add_message', {
    agent_id: a.agent,
    datapack_id: a.datapackId,
    conversation_id: a.conversation,
    input: t.input,
    output: t.output,
    reasoning: t.reasoning,
    plan: t.plan,
    metadata: JSON.stringify(t.metadata),
    seed: t.seed,
  });

export interface SavedTurn {
  conversationId: string;
  agent: string;
  createdAt: string;
  input: string;
  output: string;
  reasoning: string;
  metadata: Json;
}

const TURNS_PER_PAGE = 100;

/** Every turn of a conversation, oldest first. Meko shows a conversation only to the agent that owns it. */
export async function readTurns(
  meko: MekoTools,
  a: { datapackId: string; agent: string; conversation: string },
): Promise<SavedTurn[]> {
  const out: SavedTurn[] = [];
  for (;;) {
    const reply = asJson(
      await meko.call('conversation_get', {
        conversation_id: a.conversation,
        agent_id: a.agent,
        datapack_id: a.datapackId,
        include_messages: true,
        limit: TURNS_PER_PAGE,
        offset: out.length,
      }),
    );
    const page = Array.isArray(reply.messages) ? reply.messages.map(asJson) : [];
    for (const m of page)
      out.push({
        conversationId: a.conversation,
        agent: a.agent,
        createdAt: nonEmpty(m.created_at) ?? '',
        input: String(m.input ?? ''),
        output: String(m.output ?? ''),
        reasoning: String(m.reasoning ?? ''),
        metadata: asJson(m.metadata),
      });
    if (page.length === 0 || out.length >= Number(reply.message_count ?? 0)) return out;
  }
}

/** Files some text as an artifact, and returns the hash of its bytes, which is its key in Meko. */
export async function putArtifact(
  meko: MekoTools,
  a: { datapackId: string; agent: string; conversation: string; filename: string; text: string },
): Promise<string> {
  const hash = sha256(a.text);
  const reply = asJson(
    await meko.call('artifact_put', {
      filename: a.filename,
      content_type: 'application/json',
      content_base64: base64(a.text),
      datapack_id: a.datapackId,
      agent_id: a.agent,
      conversation_id: a.conversation,
    }),
  );
  const kept = nonEmpty(reply.content_hash);
  if (kept && kept !== hash)
    throw new MekoError(`artifact_put kept ${a.filename} under ${kept}, not ${hash}`, 'bad_reply');
  return hash;
}

export type Fetched = { text: string; problem: null } | { text: null; problem: string; gone: boolean };

/** An artifact's text by its hash, or why it cannot be had. Bytes that do not hash to their key are not returned. */
export async function getArtifact(
  meko: MekoTools,
  a: { datapackId: string; agent: string; conversation: string; hash: string },
): Promise<Fetched> {
  let reply: Json;
  try {
    reply = asJson(
      await meko.call('artifact_get', {
        content_hash: a.hash,
        datapack_id: a.datapackId,
        agent_id: a.agent,
        conversation_id: a.conversation,
      }),
    );
  } catch (e) {
    if (e instanceof MekoError && /not[_ ]?found|expired|deleted/i.test(`${e.code} ${e.message}`))
      return { text: null, problem: `it is not in the datapack any more (Meko says ${e.code})`, gone: true };
    throw e;
  }
  if (typeof reply.content_base64 !== 'string')
    return { text: null, problem: 'Meko returned it without its content', gone: false };
  const bytes = Buffer.from(reply.content_base64, 'base64');
  if (sha256(bytes) !== a.hash)
    return { text: null, problem: 'its content does not match its hash', gone: false };
  return { text: bytes.toString('utf8'), problem: null };
}
