/**
 * An in-memory stand-in for Meko, for tests and for running the demo with no
 * account. It answers the tools ContextCourt calls with the reply shapes Meko
 * documents (src/meko/docs/api.md in yugabyte/meko), so the pipeline code is the
 * same either way. Its search is plain keyword overlap, not Meko's hybrid
 * vector + keyword search, so retrieval quality here is a floor, not Meko's.
 * Every report generated over it says `in-memory`.
 */
import { createHash, randomUUID } from 'node:crypto';
import { MekoError, type Json, type MekoTools } from './client';

interface Memory {
  id: string;
  memory: string;
  agent_id: string;
  conversation_id: string;
  metadata: Json | null;
  datapack_id: string;
  promoted: boolean;
  created_at: string;
}

interface Turn {
  message_id: string;
  input: string;
  output: string;
  reasoning: string;
  plan: string;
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
}

export interface RecordedCall {
  tool: string;
  args: Json;
}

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

export class InMemoryMeko implements MekoTools {
  readonly endpoint = 'in-memory';
  readonly calls: RecordedCall[] = [];
  private readonly datapacks = new Map<string, string>();
  private readonly memories: Memory[] = [];
  private readonly conversations = new Map<string, Conversation>();
  private readonly artifacts = new Map<string, { filename: string; bytes: number }>();
  /** Lowest overlap a memory needs to be returned. */
  constructor(private readonly floor = 0.2) {}

  async call(tool: string, args: Json): Promise<unknown> {
    this.calls.push({ tool, args });
    switch (tool) {
      case 'datapack_create': {
        const name = str(args.name);
        if (name.length < 3) throw new MekoError('datapack_create: VALIDATION_ERROR', 'VALIDATION_ERROR');
        for (const [id, n] of this.datapacks) if (n === name) return { datapack_id: id, agent_id: '', name };
        const id = randomUUID();
        this.datapacks.set(id, name);
        return { datapack_id: id, agent_id: str(args.agent_id, 'meko_agent'), name };
      }
      case 'datapack_list':
        return [...this.datapacks].map(([datapack_id, datapack_name]) => ({
          datapack_id,
          datapack_name,
          grant: 'owner',
        }));
      case 'conversation_create': {
        const session = str(args.session_id, randomUUID());
        const agent = str(args.agent_id, 'meko_agent');
        for (const c of this.conversations.values()) {
          if (c.session_id === session && c.agent_id === agent)
            return { id: c.id, agent_id: agent, run_id: c.id, title: c.title };
        }
        const id = randomUUID().replace(/-/g, '');
        this.conversations.set(id, {
          id,
          agent_id: agent,
          datapack_id: str(args.datapack_id),
          session_id: session,
          title: str(args.title),
          turns: [],
        });
        return { id, agent_id: agent, run_id: id, title: str(args.title) };
      }
      case 'conversation_add_message': {
        const conv = this.conversations.get(str(args.conversation_id).replace(/-/g, ''));
        if (!conv) throw new MekoError('conversation_add_message: not_found', 'not_found');
        if (conv.agent_id !== str(args.agent_id, 'meko_agent'))
          throw new MekoError('conversation_add_message: agent_id_mismatch', 'agent_id_mismatch');
        const turn: Turn = {
          message_id: randomUUID(),
          input: str(args.input),
          output: str(args.output),
          reasoning: str(args.reasoning),
          plan: str(args.plan),
          metadata: readMetadata(args.metadata),
          created_at: new Date().toISOString(),
        };
        conv.turns.push(turn);
        return { status: 'accepted', message_id: turn.message_id, conversation_id: conv.id };
      }
      case 'memory_add': {
        const text = str(args.text);
        if (!text) throw new MekoError('memory_add: messages_missing', 'messages_missing');
        const m: Memory = {
          id: randomUUID(),
          memory: text,
          agent_id: str(args.agent_id, 'meko_agent'),
          conversation_id: str(args.conversation_id),
          metadata: readMetadata(args.metadata),
          datapack_id: str(args.datapack_id),
          promoted: false,
          created_at: new Date().toISOString(),
        };
        this.memories.push(m);
        return {
          results: [{ id: m.id, memory: m.memory, event: 'ADD', actor_id: m.agent_id, role: 'user' }],
        };
      }
      case 'memory_promote': {
        const ids = Array.isArray(args.memory_ids) ? (args.memory_ids as string[]) : [];
        if (ids.length === 0)
          throw new MekoError('memory_promote: memory_ids_required', 'memory_ids_required');
        const inserted: string[] = [];
        const notFound: string[] = [];
        for (const id of ids) {
          const m = this.memories.find((x) => x.id === id);
          if (m && !m.promoted) {
            m.promoted = true;
            inserted.push(id);
          } else notFound.push(id);
        }
        return { inserted_ids: inserted, updated_ids: [], not_found_ids: notFound };
      }
      case 'context_search': {
        const query = str(args.query);
        const datapack = str(args.datapack_id);
        const limit = Number(args.limit ?? 8);
        const pool = this.memories.filter((m) => !datapack || m.datapack_id === datapack);
        const hits = pool
          .map((m, order) => ({ m, order, score: overlapScore(query, m.memory) }))
          .filter((h) => h.score >= this.floor)
          // Ties go to the older memory, so the same datapack always answers in the same order.
          .sort((a, b) => b.score - a.score || a.order - b.order)
          .slice(0, limit)
          .map(({ m, score }) => ({
            id: m.id,
            memory: m.memory,
            score: Number(score.toFixed(3)),
            agent_id: m.agent_id,
            run_id: m.conversation_id,
            metadata: m.metadata,
            created_at: m.created_at,
          }));
        // Meko Cloud's estimate: 200 tokens per memory sent, against the whole pool.
        const sent = hits.length * 200;
        const baseline = Math.max(pool.length * 200, 10_000);
        return {
          results: { knowledge_base: [], memory: hits, conversation: { hits: [], thread: [] } },
          token_savings: hits.length
            ? { tokens_sent: sent, tokens_if_raw: baseline, tokens_saved: baseline - sent }
            : {},
        };
      }
      case 'artifact_put': {
        const b64 = str(args.content_base64);
        const bytes = Buffer.from(b64, 'base64');
        const hash = createHash('sha256').update(bytes).digest('hex');
        this.artifacts.set(hash, { filename: str(args.filename), bytes: bytes.length });
        return {
          artifact_id: hash.slice(0, 32),
          content_hash: hash,
          filename: str(args.filename),
          content_type: str(args.content_type),
          size_bytes: bytes.length,
          stored_in: 'db',
          created_at: new Date().toISOString(),
        };
      }
      default:
        throw new MekoError(`unknown tool ${tool}`, 'rpc_-32602');
    }
  }

  /** For tests and the report: what the datapack now holds. */
  snapshot() {
    return {
      memories: this.memories.length,
      collective: this.memories.filter((m) => m.promoted).length,
      conversations: this.conversations.size,
      turns: [...this.conversations.values()].reduce((n, c) => n + c.turns.length, 0),
      artifacts: this.artifacts.size,
    };
  }
}
