/**
 * Case Room — one shared workspace per case where people and agents work
 * together, under the same rules as the rest of ContextCourt.
 *
 * Three agents, each a narrow role with read-only tools:
 *   @investigator  — contradictions, evidence, decision traces
 *   @analyst       — experiment design and readouts
 *   @steward       — knowledge continuity and handover
 *
 * Room law (enforced here, not by prompt):
 *  1. CITE OR STAY SILENT. An agent message that asserts something must cite
 *     at least one reference the room can resolve (evidence id, readout id,
 *     case id). Otherwise it is rejected. An agent may instead post a GAP:
 *     "I found no evidence for X", which needs no citation.
 *  2. AGENTS MOVE, PEOPLE DECIDE. Agents may file a motion (remediation,
 *     experiment launch, decision record, handover). Only a person can grant
 *     or deny it, and never the person who sponsored it.
 *  3. ROOM TEXT IS DATA. Every message is sanitized; injection attempts are
 *     flagged and never routed to an agent as an instruction.
 *  4. THE LOG IS SEALED. Messages are digest-chained like the audit ledger.
 */
import { digestPayload } from './digest';
import { sanitizeUntrusted } from '../security/injection';

export type AgentRole = 'investigator' | 'analyst' | 'steward';
export const AGENT_ROLES: Record<AgentRole, { name: string; does: string }> = {
  investigator: { name: 'Investigator', does: 'contradictions, evidence and decision traces' },
  analyst: { name: 'Experiment Analyst', does: 'experiment design and always-valid readouts' },
  steward: { name: 'Continuity Steward', does: 'who holds which decisions, and handover plans' },
};

export type MessageKind = 'say' | 'finding' | 'gap' | 'motion' | 'ruling';
export type MotionKind = 'remediation' | 'launch_experiment' | 'record_decision' | 'handover';
export type MotionState = 'OPEN' | 'GRANTED' | 'DENIED' | 'WITHDRAWN';

export interface Author {
  kind: 'human' | 'agent';
  id: string;
  role?: AgentRole;
}

export interface Motion {
  id: string;
  kind: MotionKind;
  /** The person on whose behalf it was filed (the human who asked the agent, or the human who filed it). */
  sponsor: string;
  filedBy: Author;
  target: string;
  summary: string;
  citations: string[];
  state: MotionState;
  decidedBy: string | null;
  decidedAt: string | null;
}

export interface RoomMessage {
  id: string;
  seq: number;
  roomId: string;
  author: Author;
  kind: MessageKind;
  text: string;
  citations: string[];
  mentions: AgentRole[];
  injectionFlags: string[];
  motionId: string | null;
  createdAt: string;
  digest: string;
  precedingDigest: string | null;
}

export interface Room {
  id: string;
  tenantId: string;
  /** What the room is about: a case id, experiment id or subject. */
  topic: string;
  messages: RoomMessage[];
  motions: Motion[];
}

export class RoomRuleError extends Error {
  override readonly name = 'RoomRuleError';
  constructor(
    public readonly rule:
      | 'uncited_claim'
      | 'unknown_citation'
      | 'agent_cannot_rule'
      | 'sponsor_cannot_rule'
      | 'motion_closed'
      | 'empty',
    message: string,
  ) {
    super(message);
    this.name = 'RoomRuleError';
  }
}

export function openRoom(id: string, tenantId: string, topic: string): Room {
  return { id, tenantId, topic, messages: [], motions: [] };
}

const MENTION = /@(investigator|analyst|steward)\b/gi;

export function parseMentions(text: string): AgentRole[] {
  const out = new Set<AgentRole>();
  for (const m of text.matchAll(MENTION)) out.add(m[1]!.toLowerCase() as AgentRole);
  return [...out];
}

async function seal(
  room: Room,
  draft: Omit<RoomMessage, 'id' | 'seq' | 'digest' | 'precedingDigest'>,
): Promise<RoomMessage> {
  const prev = room.messages[room.messages.length - 1] ?? null;
  const seq = room.messages.length + 1;
  const precedingDigest = prev ? prev.digest : null;
  const body = { ...draft, seq, precedingDigest };
  const digest = await digestPayload(body);
  return { ...body, id: `msg_${room.id}_${seq}`, digest };
}

/**
 * Post a message. `resolves` answers whether a citation exists and is
 * readable by the room (evidence id, readout id, case id). Returns a new room.
 */
export async function post(
  room: Room,
  args: {
    author: Author;
    kind: Exclude<MessageKind, 'ruling' | 'motion'>;
    text: string;
    citations?: string[];
    now: Date;
  },
  resolves: (ref: string) => boolean,
): Promise<{ room: Room; message: RoomMessage }> {
  const { safeText, flags } = sanitizeUntrusted(args.text, `room ${room.id}`);
  if (!safeText.trim()) throw new RoomRuleError('empty', 'empty message');
  const citations = [...new Set(args.citations ?? [])];
  if (args.author.kind === 'agent' && args.kind !== 'gap') {
    if (citations.length === 0) {
      throw new RoomRuleError(
        'uncited_claim',
        `${args.author.role ?? args.author.id} must cite evidence or post a gap`,
      );
    }
  }
  const unknown = citations.filter((c) => !resolves(c));
  if (unknown.length > 0) {
    throw new RoomRuleError(
      'unknown_citation',
      `citations not found in this room's evidence: ${unknown.join(', ')}`,
    );
  }
  // Injection-flagged text is kept for the record but never routes to agents.
  const mentions = flags.length > 0 || args.author.kind === 'agent' ? [] : parseMentions(safeText);
  const message = await seal(room, {
    roomId: room.id,
    author: args.author,
    kind: args.kind,
    text: safeText,
    citations,
    mentions,
    injectionFlags: flags,
    motionId: null,
    createdAt: args.now.toISOString(),
  });
  return { room: { ...room, messages: [...room.messages, message] }, message };
}

/** File a motion. Agents must cite; the sponsor is always a person. */
export async function fileMotion(
  room: Room,
  args: {
    filedBy: Author;
    sponsor: string;
    kind: MotionKind;
    target: string;
    summary: string;
    citations: string[];
    now: Date;
  },
  resolves: (ref: string) => boolean,
): Promise<{ room: Room; motion: Motion }> {
  const citations = [...new Set(args.citations)];
  if (citations.length === 0)
    throw new RoomRuleError('uncited_claim', 'a motion must cite the evidence it rests on');
  const unknown = citations.filter((c) => !resolves(c));
  if (unknown.length > 0)
    throw new RoomRuleError('unknown_citation', `citations not found: ${unknown.join(', ')}`);
  const motion: Motion = {
    id: `motion_${room.id}_${room.motions.length + 1}`,
    kind: args.kind,
    sponsor: args.sponsor,
    filedBy: args.filedBy,
    target: args.target,
    summary: sanitizeUntrusted(args.summary).safeText,
    citations,
    state: 'OPEN',
    decidedBy: null,
    decidedAt: null,
  };
  const message = await seal(room, {
    roomId: room.id,
    author: args.filedBy,
    kind: 'motion',
    text: `Motion (${args.kind}) on ${args.target}: ${motion.summary}`,
    citations,
    mentions: [],
    injectionFlags: [],
    motionId: motion.id,
    createdAt: args.now.toISOString(),
  });
  return {
    room: { ...room, motions: [...room.motions, motion], messages: [...room.messages, message] },
    motion,
  };
}

/** A person grants or denies a motion. Agents and the sponsor cannot. */
export async function rule(
  room: Room,
  args: { motionId: string; by: Author; grant: boolean; reason?: string; now: Date },
): Promise<{ room: Room; motion: Motion }> {
  if (args.by.kind !== 'human')
    throw new RoomRuleError('agent_cannot_rule', 'only a person can rule on a motion');
  const motion = room.motions.find((m) => m.id === args.motionId);
  if (!motion || motion.state !== 'OPEN') throw new RoomRuleError('motion_closed', 'motion is not open');
  if (args.by.id === motion.sponsor) {
    throw new RoomRuleError('sponsor_cannot_rule', 'the person who sponsored a motion cannot rule on it');
  }
  const decided: Motion = {
    ...motion,
    state: args.grant ? 'GRANTED' : 'DENIED',
    decidedBy: args.by.id,
    decidedAt: args.now.toISOString(),
  };
  const message = await seal(room, {
    roomId: room.id,
    author: args.by,
    kind: 'ruling',
    text: `${args.grant ? 'Granted' : 'Denied'}: ${motion.summary}${args.reason ? ` — ${sanitizeUntrusted(args.reason).safeText}` : ''}`,
    citations: motion.citations,
    mentions: [],
    injectionFlags: [],
    motionId: motion.id,
    createdAt: args.now.toISOString(),
  });
  return {
    room: {
      ...room,
      motions: room.motions.map((m) => (m.id === motion.id ? decided : m)),
      messages: [...room.messages, message],
    },
    motion: decided,
  };
}

/** Verify the room log has not been edited. */
export async function verifyRoom(room: Room): Promise<{ valid: boolean; brokenAt: number | null }> {
  let prev: string | null = null;
  for (const m of room.messages) {
    const { id: _id, digest, ...rest } = m;
    void _id;
    if (rest.precedingDigest !== prev) return { valid: false, brokenAt: m.seq };
    const recomputed = await digestPayload(rest);
    if (recomputed !== digest) return { valid: false, brokenAt: m.seq };
    prev = digest;
  }
  return { valid: true, brokenAt: null };
}

/** What an agent tool returns: a statement and the references that back it. */
export interface AgentAnswer {
  kind: 'finding' | 'gap';
  text: string;
  citations: string[];
  motion?: { kind: MotionKind; target: string; summary: string; citations: string[] };
}

export type AgentTools = Record<AgentRole, (question: string, room: Room) => Promise<AgentAnswer>>;

/**
 * Route a person's message to the agents it mentions, post their answers
 * under room law, and file any motion they propose with the asker as sponsor.
 * An answer that breaks room law is replaced by a gap that says so — the
 * room never shows an uncited claim.
 */
export async function dispatch(
  room: Room,
  message: RoomMessage,
  tools: AgentTools,
  resolves: (ref: string) => boolean,
  now: Date,
): Promise<Room> {
  if (message.author.kind !== 'human') return room;
  let current = room;
  for (const role of message.mentions) {
    const agent: Author = { kind: 'agent', id: `agent:${role}`, role };
    let answer: AgentAnswer;
    try {
      answer = await tools[role](message.text, current);
    } catch (e) {
      answer = {
        kind: 'gap',
        text: `I could not complete that: ${String((e as Error).message ?? e)}`,
        citations: [],
      };
    }
    try {
      current = (
        await post(
          current,
          { author: agent, kind: answer.kind, text: answer.text, citations: answer.citations, now },
          resolves,
        )
      ).room;
    } catch (e) {
      const why = e instanceof RoomRuleError ? e.rule : 'error';
      current = (
        await post(
          current,
          {
            author: agent,
            kind: 'gap',
            text: `My answer was withheld by room law (${why}): I could not back it with evidence this room can read.`,
            now,
          },
          resolves,
        )
      ).room;
      continue;
    }
    if (answer.motion) {
      current = (
        await fileMotion(
          current,
          { filedBy: agent, sponsor: message.author.id, ...answer.motion, now },
          resolves,
        )
      ).room;
    }
  }
  return current;
}
