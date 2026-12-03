/**
 * Temporal knowledge graph: the loop's semantic, temporal and relational memory.
 *
 * Facts are bi-temporal, as in Graphiti/Zep:
 *  - validFrom / validTo: when the fact held in the world (from the source's
 *    own timestamps);
 *  - recordedAt / expiredAt: when this system learned it and when it stopped
 *    believing it (correction or forgetting).
 *
 * One deliberate difference from Graphiti: a newer contradicting statement
 * does NOT close an older fact. Two incompatible facts with overlapping
 * validity are a conflict for a person to resolve. Only an explicit
 * supersession ("this supersedes the 2024 policy") closes validity.
 *
 * Entity resolution is deterministic: subjects with the same content tokens
 * (lowercase, singular, stopwords removed) are one entity, so "Refunds" and
 * "the refund" meet. People and issues are entities too, which gives the
 * relational edges retrieval walks. No embeddings: retrieval is lexical seed +
 * graph expansion, and every returned fact carries the path that reached it.
 */
import type { EvidenceRecord, Proposition } from '../core/types';
import { UNSPECIFIED_SUBJECT } from '../core/normalizer';
import { conditionsOverlap } from '../core/conditions';
import { supersessionInfo } from '../core/contradiction';
import { digestPayload } from '../core/digest';
import { keyPart, scan, shortId, type OsKvs } from './store';

export type EntityKind = 'subject' | 'person' | 'issue';

export interface Entity {
  id: string;
  tenantId: string;
  kind: EntityKind;
  name: string;
  aliases: string[];
}

export type FactStatus = 'active' | 'superseded' | 'corrected';

export interface Fact {
  id: string;
  tenantId: string;
  subjectId: string;
  subject: string;
  predicate: string;
  object: string;
  condition: string | null;
  validFrom: string;
  validTo: string | null;
  recordedAt: string;
  expiredAt: string | null;
  status: FactStatus;
  supersededBy: string | null;
  correction: { by: string; reason: string } | null;
  confidence: number;
  /** Who stated it, when known. */
  statedBy: string | null;
  issueKey: string | null;
  provenance: { evidenceId: string; sourceSystem: string; sourceObjectId: string; statement: string };
}

export interface FactConflict {
  a: Fact;
  b: Fact;
  rule: 'opposing_polarity' | 'distinct_owner' | 'distinct_value';
  overlap: { from: string; to: string | null };
}

export interface RetrievedFact {
  fact: Fact;
  score: number;
  hops: number;
  /** How retrieval reached this fact, for the reader. */
  path: string[];
}

export interface Tombstone {
  tenantId: string;
  sourceObjectId: string;
  factCount: number;
  factDigest: string;
  by: string;
  at: string;
  reason: string;
}

const STOP = new Set([
  'the',
  'a',
  'an',
  'this',
  'that',
  'these',
  'those',
  'is',
  'are',
  'was',
  'were',
  'all',
  'any',
]);
const POLAR = new Set(['requiresAdditionalApproval', 'approved', 'forbidden', 'releaseReady']);

export function tokens(text: string): string[] {
  return [
    ...new Set(
      text
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 2 && !STOP.has(w))
        .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)),
    ),
  ].sort();
}

/** Canonical entity id for a subject: same content tokens → same entity. */
export function subjectEntityId(subject: string): string | null {
  if (subject === UNSPECIFIED_SUBJECT) return null;
  const t = tokens(subject);
  return t.length ? `subject:${t.join('-')}` : null;
}

function incompatible(a: Fact, b: Fact): FactConflict['rule'] | null {
  if (a.predicate !== b.predicate || a.subjectId !== b.subjectId) return null;
  if (POLAR.has(a.predicate)) return a.object !== b.object ? 'opposing_polarity' : null;
  if (a.predicate === 'owner') return a.object !== b.object ? 'distinct_owner' : null;
  if (a.predicate.startsWith('value:')) return a.object !== b.object ? 'distinct_value' : null;
  return null;
}

function overlapOf(a: Fact, b: Fact): { from: string; to: string | null } | null {
  const from = a.validFrom > b.validFrom ? a.validFrom : b.validFrom;
  const ends = [a.validTo, b.validTo].filter((x): x is string => x !== null).sort();
  const to = ends[0] ?? null;
  return to === null || from < to ? { from, to } : null;
}

function heldAt(f: Fact, at: string, knownAt?: string): boolean {
  if (!(f.validFrom <= at && (f.validTo === null || at < f.validTo))) return false;
  if (knownAt === undefined) return f.status !== 'corrected';
  return f.recordedAt <= knownAt && (f.expiredAt === null || knownAt < f.expiredAt);
}

export class TemporalGraph {
  constructor(
    private readonly kvs: OsKvs,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private factKey(t: string, id: string) {
    return `kgf:${t}:${id}`;
  }

  async facts(tenantId: string): Promise<Fact[]> {
    return (await scan<Fact>(this.kvs, `kgf:${tenantId}:`))
      .map((r) => r.value)
      .filter((f) => f.tenantId === tenantId);
  }

  async entities(tenantId: string): Promise<Entity[]> {
    return (await scan<Entity>(this.kvs, `kge:${tenantId}:`)).map((r) => r.value);
  }

  private async upsertEntity(tenantId: string, id: string, kind: EntityKind, name: string): Promise<void> {
    const key = `kge:${tenantId}:${keyPart(id)}`;
    const cur = (await this.kvs.get(key)) as Entity | undefined;
    if (!cur) {
      await this.kvs.set(key, { id, tenantId, kind, name, aliases: [name] });
    } else if (!cur.aliases.includes(name) && cur.aliases.length < 20) {
      await this.kvs.set(key, { ...cur, aliases: [...cur.aliases, name] });
    }
  }

  /**
   * Ingest what an analysis read. Idempotent: a fact's id is derived from its
   * evidence and claim, so re-ingesting the same source changes nothing.
   */
  async ingest(
    tenantId: string,
    evidence: EvidenceRecord[],
    propositions: Proposition[],
    authors: Record<string, string | null> = {},
  ): Promise<{ added: number; superseded: number }> {
    const byId = new Map(evidence.map((e) => [e.id, e]));
    const existing = await this.facts(tenantId);
    const known = new Set(existing.map((f) => f.id));
    const recordedAt = this.now().toISOString();
    const added: Fact[] = [];
    for (const p of propositions) {
      const ev = byId.get(p.evidenceId);
      const subjectId = subjectEntityId(p.subject);
      if (!ev || !subjectId || p.inferred) continue;
      const id = shortId('fact', tenantId, p.evidenceId, p.subject, p.predicate, p.object, p.condition ?? '');
      if (known.has(id)) continue;
      known.add(id);
      const issueKey = /^[A-Z][A-Z0-9]+-\d+/.exec(ev.sourceObjectId)?.[0] ?? null;
      const fact: Fact = {
        id,
        tenantId,
        subjectId,
        subject: p.subject,
        predicate: p.predicate,
        object: p.object,
        condition: p.condition,
        validFrom: ev.sourceUpdatedAt || ev.observedAt,
        validTo: null,
        recordedAt,
        expiredAt: null,
        status: 'active',
        supersededBy: null,
        correction: null,
        confidence: ev.verification === 'verified' ? 1 : 0.9,
        statedBy: authors[ev.id] ?? null,
        issueKey,
        provenance: {
          evidenceId: ev.id,
          sourceSystem: ev.sourceSystem,
          sourceObjectId: ev.sourceObjectId,
          statement: p.originalText,
        },
      };
      added.push(fact);
      await this.upsertEntity(tenantId, subjectId, 'subject', p.subject);
      if (fact.statedBy)
        await this.upsertEntity(tenantId, `person:${fact.statedBy}`, 'person', fact.statedBy);
      if (issueKey) await this.upsertEntity(tenantId, `issue:${issueKey}`, 'issue', issueKey);
      await this.kvs.set(this.factKey(tenantId, id), fact);
    }

    // Explicit supersession closes validity on the same subject and predicate.
    let superseded = 0;
    const all = [...existing, ...added];
    for (const f of added) {
      const text = byId.get(f.provenance.evidenceId)?.extractedText ?? '';
      if (supersessionInfo(text).supersedes.length === 0) continue;
      for (const old of all) {
        if (old.id === f.id || old.subjectId !== f.subjectId || old.predicate !== f.predicate) continue;
        if (old.status !== 'active' || old.validTo !== null || old.validFrom >= f.validFrom) continue;
        const closed: Fact = { ...old, validTo: f.validFrom, status: 'superseded', supersededBy: f.id };
        await this.kvs.set(this.factKey(tenantId, old.id), closed);
        Object.assign(old, closed);
        superseded += 1;
      }
    }
    return { added: added.length, superseded };
  }

  /** Facts that held at `at` (world time); with `knownAt`, as this system knew them then. */
  async asOf(
    tenantId: string,
    at: string,
    opts: { subject?: string; knownAt?: string } = {},
  ): Promise<Fact[]> {
    const sid = opts.subject ? subjectEntityId(opts.subject) : null;
    return (await this.facts(tenantId))
      .filter((f) => (sid ? f.subjectId === sid : true) && heldAt(f, at, opts.knownAt))
      .sort((a, b) => a.subjectId.localeCompare(b.subjectId) || a.validFrom.localeCompare(b.validFrom));
  }

  /** Incompatible facts whose validity overlaps (optionally at one instant). */
  async conflicts(tenantId: string, opts: { subject?: string; at?: string } = {}): Promise<FactConflict[]> {
    const sid = opts.subject ? subjectEntityId(opts.subject) : null;
    const fs = (await this.facts(tenantId)).filter(
      (f) =>
        f.status !== 'corrected' && (sid ? f.subjectId === sid : true) && (!opts.at || heldAt(f, opts.at)),
    );
    const out: FactConflict[] = [];
    for (let i = 0; i < fs.length; i++)
      for (let j = i + 1; j < fs.length; j++) {
        const a = fs[i]!;
        const b = fs[j]!;
        if (a.provenance.evidenceId === b.provenance.evidenceId) continue;
        const rule = incompatible(a, b);
        if (!rule || conditionsOverlap(a.condition, b.condition) === false) continue;
        const overlap = overlapOf(a, b);
        if (overlap) out.push({ a, b, rule, overlap });
      }
    return out;
  }

  /** Timeline of one subject: every fact, ordered by world time. */
  async timeline(tenantId: string, subject: string): Promise<Fact[]> {
    const sid = subjectEntityId(subject);
    return (await this.facts(tenantId))
      .filter((f) => f.subjectId === sid)
      .sort((a, b) => a.validFrom.localeCompare(b.validFrom));
  }

  /** A person marks a fact wrong. It stays in history (expiredAt), never silently deleted. */
  async correct(tenantId: string, factId: string, by: string, reason: string): Promise<Fact | null> {
    const f = (await this.kvs.get(this.factKey(tenantId, factId))) as Fact | undefined;
    if (!f || f.tenantId !== tenantId) return null;
    const out: Fact = {
      ...f,
      status: 'corrected',
      expiredAt: this.now().toISOString(),
      correction: { by, reason },
    };
    await this.kvs.set(this.factKey(tenantId, factId), out);
    return out;
  }

  /**
   * Explicit forgetting: delete every fact read from one source. A tombstone
   * keeps the count and a digest of what was removed, never the content.
   */
  async forget(tenantId: string, sourceObjectId: string, by: string, reason: string): Promise<Tombstone> {
    const gone = (await this.facts(tenantId)).filter(
      (f) =>
        f.provenance.sourceObjectId === sourceObjectId ||
        f.provenance.sourceObjectId.startsWith(`${sourceObjectId}:`),
    );
    for (const f of gone) await this.kvs.delete(this.factKey(tenantId, f.id));
    const t: Tombstone = {
      tenantId,
      sourceObjectId,
      factCount: gone.length,
      factDigest: await digestPayload(gone.map((f) => f.id).sort()),
      by,
      at: this.now().toISOString(),
      reason,
    };
    await this.kvs.set(`kgt:${tenantId}:${keyPart(sourceObjectId)}:${Date.parse(t.at)}`, t);
    return t;
  }

  async tombstones(tenantId: string): Promise<Tombstone[]> {
    return (await scan<Tombstone>(this.kvs, `kgt:${tenantId}:`)).map((r) => r.value);
  }

  /**
   * Graph retrieval. Seeds: subjects whose tokens overlap the query, or the
   * facts of a named issue. Expansion: from each seed fact to the people who
   * stated it, then to their other facts (2 hops). Score favors closeness,
   * conflict involvement, confidence and recency. `canRead` re-checks each
   * source for the person asking; facts they cannot read are never returned.
   */
  async retrieve(
    tenantId: string,
    query: { text?: string; issueKey?: string; at?: string },
    canRead: (sourceObjectIds: string[]) => Promise<Set<string>> = async (ids) => new Set(ids),
    limit = 25,
  ): Promise<{ facts: RetrievedFact[]; conflicts: FactConflict[]; withheld: number }> {
    const at = query.at ?? this.now().toISOString();
    const all = (await this.facts(tenantId)).filter((f) => f.status !== 'corrected');
    const qTokens = new Set(tokens(query.text ?? ''));
    const found = new Map<string, RetrievedFact>();
    const put = (fact: Fact, hops: number, path: string[]) => {
      const cur = found.get(fact.id);
      if (!cur || cur.hops > hops) found.set(fact.id, { fact, score: 0, hops, path });
    };
    for (const f of all) {
      const overlap = tokens(f.subject).filter((t) => qTokens.has(t));
      if (query.issueKey && f.issueKey === query.issueKey) put(f, 0, [`stated in ${f.issueKey}`]);
      else if (overlap.length) put(f, 0, [`subject matches "${overlap.join(' ')}"`]);
    }
    const seeds = [...found.values()];
    const seedSubjects = new Set(seeds.map((s) => s.fact.subjectId));
    for (const s of seeds) {
      for (const f of all) {
        if (f.subjectId === s.fact.subjectId) put(f, 1, [...s.path, `same subject "${f.subject}"`]);
        else if (s.fact.statedBy && f.statedBy === s.fact.statedBy && !seedSubjects.has(f.subjectId))
          put(f, 2, [...s.path, `also stated by ${f.statedBy}`]);
      }
    }
    const conflicts = (await this.conflicts(tenantId)).filter((c) => found.has(c.a.id) || found.has(c.b.id));
    const inConflict = new Set(conflicts.flatMap((c) => [c.a.id, c.b.id]));
    const nowMs = Date.parse(at);
    for (const r of found.values()) {
      const ageDays = Math.max(0, (nowMs - Date.parse(r.fact.validFrom)) / 86_400_000);
      r.score =
        1 / (1 + r.hops) +
        (inConflict.has(r.fact.id) ? 0.5 : 0) +
        0.2 * r.fact.confidence +
        0.2 * Math.exp(-ageDays / 90) -
        (heldAt(r.fact, at) ? 0 : 0.4);
    }
    const ranked = [...found.values()].sort(
      (a, b) => b.score - a.score || a.fact.id.localeCompare(b.fact.id),
    );
    const readable = await canRead([...new Set(ranked.map((r) => r.fact.provenance.sourceObjectId))]);
    const allowed = ranked.filter((r) => readable.has(r.fact.provenance.sourceObjectId));
    const allowedIds = new Set(allowed.map((r) => r.fact.id));
    return {
      facts: allowed.slice(0, limit),
      conflicts: conflicts.filter((c) => allowedIds.has(c.a.id) && allowedIds.has(c.b.id)),
      withheld: ranked.length - allowed.length,
    };
  }
}
