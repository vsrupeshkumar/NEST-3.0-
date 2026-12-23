/**
 * An in-memory stand-in for Meko, for tests and for running the demo with no
 * account. It answers the tools ContextCourt calls with the reply shapes Meko
 * documents, and keeps the rules Meko documents for them
 * (docs.mekodata.ai/reference/mcp-server, and src/meko/docs/api.md in
 * yugabyte/meko), so code that breaks one fails here first:
 *
 *   - an argument a tool does not take is refused, as Meko Cloud refuses it;
 *   - every tool but conversation_create and conversation_list needs a
 *     conversation_id (conversation_add_message and conversation_get look a
 *     blank one up and find nothing);
 *   - conversation_list spans every agent's conversations, whatever agent_id
 *     asks, and conversation_get answers only the agent that owns one;
 *   - a datapack that does not exist is `datapack_access_denied`, and a taken
 *     datapack name is a `CONFLICT`;
 *   - a turn's plan is an array of action strings, and a seed makes a turn
 *     idempotent;
 *   - memory_promote moves a memory out of memory search into the datapack's
 *     knowledge base, where context_search finds it as a chunk, and its id is
 *     no longer found by memory_get_by_id;
 *   - a saved turn's user input becomes a memory, as Meko extracts facts from
 *     saved turns. Meko's extraction is a model's; this one keeps the input as
 *     it is, which is enough to put untagged memories beside the record.
 *
 * Its search is plain keyword overlap, not Meko's hybrid vector + keyword
 * search, so retrieval quality here is a floor, not Meko's. Every report
 * generated over it says `in-memory`.
 */
import { createHash, randomUUID } from 'node:crypto';
import { MekoError, type Json, type McpTool, type MekoTools } from './client';

interface Memory {
  id: string;
  memory: string;
  agent_id: string;
  conversation_id: string;
  metadata: Json | null;
  datapack_id: string;
  /** Set once promoted: the memory is then a knowledge-base chunk, not a memory. */
  chunk_id: string | null;
  /** Extracted from a saved turn rather than added with memory_add. */
  extracted: boolean;
  created_at: string;
}

interface Turn {
  message_id: string;
  seed: string | null;
  input: string;
  output: string;
  reasoning: string;
  plan: string[];
  metadata: Json | null;
  created_at: string;
}

interface Conversation {
  id: string;
  agent_id: string;
  datapack_id: string;
  session_id: string;
  title: string;
  turns: Turn[];
  created_at: string;
  /** When it last changed, as a counter: two changes in one millisecond keep their order. */
  touched: number;
}

interface Artifact {
  filename: string;
  content_type: string;
  bytes: Buffer;
  created_at: string;
}

export interface RecordedCall {
  tool: string;
  args: Json;
}

export interface InMemoryMekoOptions {
  /** Lowest keyword overlap a memory needs to be returned. */
  floor?: number;
  /** Turn each saved turn's user input into a memory, as Meko extracts facts from saved turns. */
  extract?: boolean;
}

/** The arguments each tool takes, as Meko documents them. Meko Cloud refuses any other. */
const ARGS: Record<string, readonly string[]> = {
  datapack_create: ['name', 'conversation_id', 'folder_id', 'datapack_id'],
  datapack_list: ['conversation_id', 'query', 'limit', 'datapack_id'],
  conversation_create: ['agent_id', 'session_id', 'datapack_id', 'title', 'run_id', 'metadata'],
  conversation_add_message: [
    'conversation_id',
    'input',
    'output',
    'agent_id',
    'reasoning',
    'plan',
    'metadata',
    'seed',
    'datapack_id',
  ],
  memory_add: ['text', 'conversation_id', 'agent_id', 'run_id', 'metadata', 'messages', 'datapack_id'],
  memory_update: ['memory_id', 'text', 'conversation_id', 'agent_id', 'datapack_id'],
  memory_promote: ['conversation_id', 'memory_ids', 'agent_id', 'datapack_id'],
  context_search: ['query', 'conversation_id', 'agent_id', 'datapack_id', 'limit', 'force_source'],
  artifact_put: ['filename', 'content_base64', 'content_type', 'conversation_id', 'datapack_id', 'agent_id'],
  artifact_get: ['content_hash', 'conversation_id', 'datapack_id', 'agent_id'],
  conversation_list: ['datapack_id', 'conversation_id', 'agent_id', 'limit', 'offset'],
  conversation_get: ['conversation_id', 'agent_id', 'include_messages', 'limit', 'offset', 'datapack_id'],
  memory_get_by_id: ['memory_id', 'conversation_id', 'agent_id', 'datapack_id'],
  memory_get_all: ['conversation_id', 'agent_id', 'datapack_id', 'promoted', 'page', 'page_size'],
};

/** Tools that take no conversation_id, or look a blank one up and find nothing. */
const NO_CONVERSATION_NEEDED = new Set([
  'conversation_create',
  'conversation_add_message',
  'conversation_list',
  'conversation_get',
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STOP_WORDS = new Set(
  'a an and are as at be by for from has have in is it its of on or that the this to was were will with must not no do does'.split(
    ' ',
  ),
);

export function terms(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t));
}

/** Keyword overlap, normalized: 0 when nothing is shared, 1 for the same terms. */
export function overlapScore(query: string, text: string): number {
  const q = new Set(terms(query));
  const t = new Set(terms(text));
  if (q.size === 0 || t.size === 0) return 0;
  let shared = 0;
  for (const w of q) if (t.has(w)) shared++;
  return shared / Math.sqrt(q.size * t.size);
}

function readMetadata(raw: unknown): Json | null {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'string') return JSON.parse(raw) as Json;
  if (typeof raw === 'object') return raw as Json;
  return null;
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' && v ? v : fallback);
const round3 = (n: number): number => Number(n.toFixed(3));
const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const nowIso = (): string => new Date().toISOString();

export class InMemoryMeko implements MekoTools {
  readonly endpoint = 'in-memory';
  readonly calls: RecordedCall[] = [];
  private readonly datapacks = new Map<string, { name: string; created_at: string }>();
  private readonly memories: Memory[] = [];
  private readonly conversations = new Map<string, Conversation>();
  /** Keyed by datapack and content hash: the same bytes are kept once per datapack. */
  private readonly artifacts = new Map<string, Artifact>();
  private readonly floor: number;
  private readonly extract: boolean;
  private defaultDatapack: string | null = null;
  private clock = 0;

  constructor(opts: InMemoryMekoOptions = {}) {
    this.floor = opts.floor ?? 0.2;
    this.extract = opts.extract ?? true;
  }

  private makeDatapack(name: string): string {
    const id = randomUUID();
    this.datapacks.set(id, { name, created_at: nowIso() });
    return id;
  }

  /** A blank datapack_id is the account's default datapack; one that does not exist is refused. */
  private datapack(args: Json): string {
    const id = str(args.datapack_id);
    if (!id) {
      this.defaultDatapack ??= this.makeDatapack('default');
      return this.defaultDatapack;
    }
    if (!this.datapacks.has(id)) throw new MekoError('datapack_access_denied', 'datapack_access_denied');
    return id;
  }

  private addMemory(m: Omit<Memory, 'id' | 'chunk_id' | 'created_at'>): Memory {
    const memory: Memory = { ...m, id: randomUUID(), chunk_id: null, created_at: nowIso() };
    this.memories.push(memory);
    return memory;
  }

  private conversationReply(c: Conversation) {
    return {
      id: c.id,
      agent_id: c.agent_id,
      user_id: 'local',
      app_id: null,
      run_id: c.id,
      title: c.title,
      metadata: null,
      created_at: c.created_at,
      updated_at: c.created_at,
    };
  }

  private artifactReply(hash: string, a: Artifact) {
    return {
      artifact_id: hash.slice(0, 32),
      content_hash: hash,
      filename: a.filename,
      content_type: a.content_type,
      size_bytes: a.bytes.length,
      stored_in: 'db',
      created_at: a.created_at,
    };
  }

  /** The tools this stand-in answers, described as `tools/list` describes Meko's: the same rules `call` keeps. */
  async listTools(): Promise<McpTool[]> {
    const types: Record<string, Json> = {
      plan: { type: 'array', items: { type: 'string' } },
      memory_ids: { type: 'array', items: { type: 'string' } },
      limit: { type: 'integer' },
      offset: { type: 'integer' },
      page: { type: 'integer' },
      page_size: { type: 'integer' },
      include_messages: { type: 'boolean' },
      promoted: { type: 'boolean' },
    };
    return Object.entries(ARGS).map(([name, args]) => ({
      name,
      inputSchema: {
        type: 'object',
        properties: Object.fromEntries(args.map((a) => [a, types[a] ?? {}])),
        required: NO_CONVERSATION_NEEDED.has(name) ? [] : ['conversation_id'],
      },
    }));
  }

  async call(tool: string, args: Json): Promise<unknown> {
    this.calls.push({ tool, args });
    const allowed = ARGS[tool];
    if (!allowed) throw new MekoError(`unknown tool ${tool}`, 'rpc_-32602');
    for (const [k, v] of Object.entries(args))
      if (v !== undefined && !allowed.includes(k))
        throw new MekoError(`${tool}: unknown argument ${k}`, 'rpc_-32602');
    if (!NO_CONVERSATION_NEEDED.has(tool) && !str(args.conversation_id))
      throw new MekoError(`${tool}: conversation_id_required`, 'conversation_id_required');

    switch (tool) {
      case 'datapack_create': {
        const name = str(args.name);
        if (name.length < 3 || name.length > 60 || /[<>]/.test(name))
          throw new MekoError('datapack_create: VALIDATION_ERROR', 'VALIDATION_ERROR');
        for (const d of this.datapacks.values())
          if (d.name === name)
            throw new MekoError(`datapack_create: CONFLICT (a datapack named ${name} exists)`, 'CONFLICT');
        return { datapack_id: this.makeDatapack(name), agent_id: 'meko_agent', name };
      }
      case 'datapack_list': {
        const q = str(args.query).toLowerCase();
        const limit = args.limit == null ? Infinity : Number(args.limit);
        return [...this.datapacks]
          .filter(([, d]) => !q || d.name.toLowerCase().includes(q))
          .reverse()
          .slice(0, limit)
          .map(([datapack_id, d]) => ({
            datapack_id,
            datapack_name: d.name,
            description: '',
            grant: 'owner',
            user_id: 'local',
            created_at: d.created_at,
            updated_at: d.created_at,
          }));
      }
      case 'conversation_create': {
        const datapack = this.datapack(args);
        const session = str(args.session_id, randomUUID());
        const agent = str(args.agent_id, 'meko_agent');
        for (const c of this.conversations.values())
          if (c.session_id === session && c.agent_id === agent) return this.conversationReply(c);
        const c: Conversation = {
          id: randomUUID().replace(/-/g, ''),
          agent_id: agent,
          datapack_id: datapack,
          session_id: session,
          title: str(args.title),
          turns: [],
          created_at: nowIso(),
          touched: ++this.clock,
        };
        this.conversations.set(c.id, c);
        return this.conversationReply(c);
      }
      case 'conversation_add_message': {
        const conv = this.conversations.get(str(args.conversation_id).replace(/-/g, ''));
        if (!conv) throw new MekoError('conversation_add_message: not_found', 'not_found');
        if (conv.agent_id !== str(args.agent_id, 'meko_agent'))
          throw new MekoError('conversation_add_message: agent_id_mismatch', 'agent_id_mismatch');
        const plan = args.plan;
        if (plan !== undefined && !(Array.isArray(plan) && plan.every((a) => typeof a === 'string')))
          throw new MekoError(
            'conversation_add_message failed: plan must be an array of action strings',
            'tool_error',
          );
        const seed = str(args.seed) || null;
        const stored = seed ? conv.turns.find((t) => t.seed === seed) : undefined;
        if (stored) return { status: 'accepted', message_id: stored.message_id, conversation_id: conv.id };
        const turn: Turn = {
          message_id: randomUUID(),
          seed,
          input: str(args.input),
          output: str(args.output),
          reasoning: str(args.reasoning),
          plan: (plan as string[] | undefined) ?? [],
          metadata: readMetadata(args.metadata),
          created_at: nowIso(),
        };
        conv.turns.push(turn);
        conv.touched = ++this.clock;
        // Meko extracts facts from the saved user turn; one that repeats a stored memory is dropped.
        if (
          this.extract &&
          turn.input &&
          !this.memories.some((m) => m.datapack_id === conv.datapack_id && m.memory === turn.input)
        )
          this.addMemory({
            memory: turn.input,
            agent_id: conv.agent_id,
            conversation_id: conv.id,
            metadata: null,
            datapack_id: conv.datapack_id,
            extracted: true,
          });
        return { status: 'accepted', message_id: turn.message_id, conversation_id: conv.id };
      }
      case 'conversation_list': {
        const datapack = this.datapack(args);
        const limit = Math.min(Number(args.limit ?? 20), 200);
        const offset = Number(args.offset ?? 0);
        const all = [...this.conversations.values()]
          .filter((c) => c.datapack_id === datapack)
          .sort((a, b) => b.touched - a.touched);
        return {
          datapack_id: datapack,
          datapack_name: this.datapacks.get(datapack)?.name ?? '',
          langfuse_project_id: null,
          limit,
          offset,
          has_more: offset + limit < all.length,
          conversations: all
            .slice(offset, offset + limit)
            .map((c) => ({ ...this.conversationReply(c), message_count: c.turns.length })),
        };
      }
      case 'conversation_get': {
        const c = this.conversations.get(str(args.conversation_id).replace(/-/g, ''));
        if (!c) throw new MekoError('conversation_get: not_found', 'not_found');
        if (c.agent_id !== str(args.agent_id, 'meko_agent'))
          throw new MekoError('conversation_get: agent_id_mismatch', 'agent_id_mismatch');
        const offset = Number(args.offset ?? 0);
        return {
          ...this.conversationReply(c),
          message_count: c.turns.length,
          ...(args.include_messages
            ? {
                messages: c.turns.slice(offset, offset + Number(args.limit ?? 100)).map((t) => ({
                  message_id: t.message_id,
                  conversation_id: c.id,
                  input: t.input,
                  output: t.output,
                  reasoning: t.reasoning,
                  plan: t.plan,
                  metadata: t.metadata ?? {},
                  created_at: t.created_at,
                })),
              }
            : {}),
        };
      }
      case 'memory_get_by_id': {
        const datapack = this.datapack(args);
        const id = str(args.memory_id);
        if (!UUID.test(id)) throw new MekoError('memory_get_by_id: invalid_memory_id', 'invalid_memory_id');
        // A promoted memory has left the memory store: its id is not found there.
        const m = this.memories.find((x) => x.id === id && x.datapack_id === datapack && !x.chunk_id);
        if (!m) throw new MekoError('memory_get_by_id: not_found', 'not_found');
        return {
          id: m.id,
          memory: m.memory,
          metadata: m.metadata ?? {},
          created_at: m.created_at,
          updated_at: m.created_at,
          user_id: 'local',
          agent_id: m.agent_id,
          run_id: m.conversation_id,
          role: 'user',
        };
      }
      case 'memory_get_all': {
        const datapack = this.datapack(args);
        const promoted = args.promoted === true;
        const size = Math.min(Number(args.page_size ?? 20), 100);
        const page = Number(args.page ?? 1);
        const all = this.memories
          .filter((m) => m.datapack_id === datapack && !!m.chunk_id === promoted)
          .reverse();
        const rows = all.slice((page - 1) * size, page * size).map((m) => ({
          id: m.id,
          conversation_id: m.conversation_id,
          agent_id: m.agent_id,
          data: m.memory,
          created_at: m.created_at,
          ...(promoted ? { promoted_to_kb_at: m.created_at } : { user_id: 'local', is_mine: true }),
        }));
        return {
          criteria: { datapack_id: datapack, user_id: 'local' },
          [promoted ? 'promoted_memories' : 'memories']: rows,
          total: all.length,
          page,
          page_size: size,
          total_pages: Math.ceil(all.length / size),
        };
      }
      case 'memory_add': {
        const datapack = this.datapack(args);
        const text = str(args.text);
        if (!text) throw new MekoError('memory_add: messages_missing', 'messages_missing');
        const m = this.addMemory({
          memory: text,
          agent_id: str(args.agent_id, 'meko_agent'),
          conversation_id: str(args.conversation_id),
          metadata: readMetadata(args.metadata),
          datapack_id: datapack,
          extracted: false,
        });
        return {
          results: [{ id: m.id, memory: m.memory, event: 'ADD', actor_id: m.agent_id, role: 'user' }],
        };
      }
      case 'memory_update': {
        const datapack = this.datapack(args);
        const text = str(args.text);
        if (!text.trim())
          throw new MekoError('memory_update: text must be a non-empty string', 'bad_request');
        // Only the agent that wrote a memory finds it here, and a promoted one has left the memory store.
        const m = this.memories.find(
          (x) =>
            x.id === str(args.memory_id) &&
            x.datapack_id === datapack &&
            x.agent_id === str(args.agent_id, 'meko_agent') &&
            !x.chunk_id,
        );
        if (!m) throw new MekoError('memory_update: not_found', 'not_found');
        m.memory = text;
        return { message: 'Memory updated successfully!' };
      }
      case 'memory_promote': {
        const datapack = this.datapack(args);
        const requested = Array.isArray(args.memory_ids) ? (args.memory_ids as unknown[]) : [];
        if (requested.length === 0)
          throw new MekoError('memory_promote: memory_ids_required', 'memory_ids_required');
        if (requested.some((id) => typeof id !== 'string' || !UUID.test(id)))
          throw new MekoError('memory_promote: invalid_memory_id', 'invalid_memory_id');
        const inserted: string[] = [];
        const notFound: string[] = [];
        for (const id of new Set(requested as string[])) {
          const m = this.memories.find((x) => x.id === id && x.datapack_id === datapack && !x.chunk_id);
          if (m) {
            m.chunk_id = randomUUID();
            inserted.push(id);
          } else notFound.push(id);
        }
        return { inserted_ids: inserted, updated_ids: [], not_found_ids: notFound };
      }
      case 'context_search': {
        const datapack = this.datapack(args);
        const query = str(args.query);
        const limit = Number(args.limit ?? 8);
        const source = str(args.force_source, 'auto');
        const wants = (s: string) => source === 'auto' || source === s;
        const inPack = this.memories.filter((m) => m.datapack_id === datapack);
        const rank = (pool: Memory[]) =>
          pool
            .map((m, order) => ({ m, order, score: overlapScore(query, m.memory) }))
            .filter((h) => h.score >= this.floor)
            // Ties go to the older memory, so the same datapack always answers in the same order.
            .sort((a, b) => b.score - a.score || a.order - b.order)
            .slice(0, limit);
        const kept = inPack.filter((m) => !m.chunk_id);
        const chunks = inPack.filter((m) => m.chunk_id);
        const memory = wants('memory')
          ? rank(kept).map(({ m, score }) => ({
              id: m.id,
              memory: m.memory,
              score: round3(score),
              agent_id: m.agent_id,
              run_id: m.conversation_id,
              metadata: m.metadata,
              created_at: m.created_at,
            }))
          : null;
        const knowledge = wants('knowledge_base')
          ? rank(chunks).map(({ m, score }) => ({
              id: m.chunk_id,
              chunk_text: m.memory,
              document_id: m.conversation_id,
              metadata_filters: { source: 'memory', agent_id: m.agent_id, memory_id: m.id },
              distance: round3(1 - score),
              match_type: 'keyword',
              rerank_score: round3(score),
            }))
          : null;
        // Meko Cloud's estimate: 200 tokens a memory and 1,000 a knowledge-base result, against the datapack.
        const sent = (memory?.length ?? 0) * 200 + (knowledge?.length ?? 0) * 1000;
        const raw = Math.max(kept.length * 200 + chunks.length * 1000, 10_000);
        return {
          results: {
            knowledge_base: knowledge,
            memory,
            conversation: wants('conversation') ? { hits: [], thread: [] } : null,
          },
          token_savings: sent ? { tokens_sent: sent, tokens_if_raw: raw, tokens_saved: raw - sent } : {},
        };
      }
      case 'artifact_put': {
        const datapack = this.datapack(args);
        const bytes = Buffer.from(str(args.content_base64), 'base64');
        if (bytes.length > 5 * 1024 * 1024)
          throw new MekoError('artifact_put: artifact_too_large', 'artifact_too_large');
        const hash = sha256(bytes);
        const key = `${datapack}:${hash}`;
        const a = this.artifacts.get(key) ?? {
          filename: str(args.filename),
          content_type: str(args.content_type),
          bytes,
          created_at: nowIso(),
        };
        this.artifacts.set(key, a);
        return this.artifactReply(hash, a);
      }
      case 'artifact_get': {
        const datapack = this.datapack(args);
        const hash = str(args.content_hash).toLowerCase();
        const a = this.artifacts.get(`${datapack}:${hash}`);
        if (!a) throw new MekoError('artifact_get: ARTIFACT_NOT_FOUND', 'ARTIFACT_NOT_FOUND');
        return { ...this.artifactReply(hash, a), content_base64: a.bytes.toString('base64') };
      }
      default:
        throw new MekoError(`unknown tool ${tool}`, 'rpc_-32602');
    }
  }

  /** For tests and the report: what the datapacks now hold. */
  snapshot() {
    return {
      /** Memories memory search still finds. */
      memories: this.memories.filter((m) => !m.chunk_id).length,
      /** Memories promoted into a knowledge base. */
      collective: this.memories.filter((m) => m.chunk_id).length,
      /** Memories written with memory_add, promoted or not. */
      added: this.memories.filter((m) => !m.extracted).length,
      /** Memories extracted from saved turns. */
      extracted: this.memories.filter((m) => m.extracted).length,
      conversations: this.conversations.size,
      turns: [...this.conversations.values()].reduce((n, c) => n + c.turns.length, 0),
      artifacts: this.artifacts.size,
    };
  }
}
