/**
 * The people web: who stated what, about which subject, in which issue, and
 * where two people's statements clash. Built only from facts the knowledge
 * graph returned to this user (already permission-filtered server-side), so
 * the web never shows a person or a quote the reader could not open.
 *
 * Layout is a small deterministic force simulation (no dependency): the same
 * facts start from the same positions and settle the same way.
 */

export interface WebFact {
  id: string;
  subject: string;
  predicate: string;
  object: string;
  statedBy: string | null;
  issueKey: string | null;
  validFrom: string;
  provenance: { sourceSystem: string; sourceObjectId: string; statement: string };
}

export interface WebConflict {
  a: WebFact;
  b: WebFact;
  rule: string;
}

export type WebNodeKind = 'person' | 'subject' | 'issue';

export interface WebNode {
  id: string;
  kind: WebNodeKind;
  label: string;
  /** Statements behind the node: drives its size. */
  weight: number;
  /** Clashes the node takes part in. */
  clashes: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Pinned by the reader (dragged). */
  fixed?: boolean;
}

export interface WebEdge {
  id: string;
  source: string;
  target: string;
  kind: 'said' | 'about' | 'clash';
  /** said: the latest value the person stated. clash: the conflicts behind it. */
  label: string;
  factIds: string[];
  conflicts: number[];
}

export interface Web {
  nodes: WebNode[];
  edges: WebEdge[];
}

export const UNKNOWN_PERSON = 'unknown author';

export const personId = (f: WebFact) => `p:${f.statedBy ?? UNKNOWN_PERSON}`;
export const subjectId = (f: WebFact) => `s:${f.subject}`;
export const issueId = (key: string) => `i:${key}`;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Ring radius per kind: people outside, subjects in the middle, issues inside. */
const RING: Record<WebNodeKind, number> = { person: 0.4, subject: 0.22, issue: 0.08 };

export function buildWeb(facts: WebFact[], conflicts: WebConflict[], width = 1000, height = 560): Web {
  const nodes = new Map<string, WebNode>();
  const edges = new Map<string, WebEdge>();
  const node = (id: string, kind: WebNodeKind, label: string) => {
    let n = nodes.get(id);
    if (!n) {
      const angle = ((hash(id) % 3600) / 3600) * Math.PI * 2;
      const r = RING[kind] * Math.min(width, height) * 1.4;
      n = {
        id,
        kind,
        label,
        weight: 0,
        clashes: 0,
        x: width / 2 + Math.cos(angle) * r,
        y: height / 2 + Math.sin(angle) * r * 0.8,
        vx: 0,
        vy: 0,
      };
      nodes.set(id, n);
    }
    return n;
  };
  const edge = (source: string, target: string, kind: WebEdge['kind']) => {
    const [s, t] = kind === 'clash' && source > target ? [target, source] : [source, target];
    const id = `${kind}:${s}|${t}`;
    let e = edges.get(id);
    if (!e) {
      e = { id, source: s, target: t, kind, label: '', factIds: [], conflicts: [] };
      edges.set(id, e);
    }
    return e;
  };

  const ordered = [...facts].sort(
    (a, b) => a.validFrom.localeCompare(b.validFrom) || a.id.localeCompare(b.id),
  );
  for (const f of ordered) {
    const p = node(personId(f), 'person', f.statedBy ?? UNKNOWN_PERSON);
    const s = node(subjectId(f), 'subject', f.subject);
    p.weight++;
    s.weight++;
    const said = edge(p.id, s.id, 'said');
    said.factIds.push(f.id);
    said.label = f.object; // latest wins: facts are in time order
    if (f.issueKey) {
      const i = node(issueId(f.issueKey), 'issue', f.issueKey);
      i.weight++;
      const about = edge(s.id, i.id, 'about');
      if (!about.factIds.includes(f.id)) about.factIds.push(f.id);
    }
  }

  conflicts.forEach((c, k) => {
    const pa = personId(c.a);
    const pb = personId(c.b);
    // Someone contradicting themselves: the clash sits on their own link to the subject.
    const e = pa === pb ? edge(pa, subjectId(c.a), 'clash') : edge(pa, pb, 'clash');
    e.conflicts.push(k);
    e.label = `${e.conflicts.length}`;
    for (const id of new Set([pa, pb, subjectId(c.a)])) {
      const n = nodes.get(id);
      if (n) n.clashes++;
    }
  });

  return { nodes: [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id)), edges: [...edges.values()] };
}

/** Keep the positions of nodes that survive a data change, so the web morphs instead of jumping. */
export function carryPositions(next: Web, prev: Web | null): Web {
  if (!prev) return next;
  const old = new Map(prev.nodes.map((n) => [n.id, n]));
  for (const n of next.nodes) {
    const o = old.get(n.id);
    if (o) Object.assign(n, { x: o.x, y: o.y, vx: o.vx, vy: o.vy, fixed: o.fixed });
  }
  return next;
}

const REST: Record<WebEdge['kind'], number> = { said: 150, about: 110, clash: 210 };

/**
 * One step of the force simulation, in place. Returns the total movement so
 * the caller can stop once the web has settled.
 */
export function stepWeb(web: Web, width: number, height: number, alpha: number): number {
  const { nodes, edges } = web;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  // Repulsion between every pair (webs here are tens of nodes).
  for (let i = 0; i < nodes.length; i++)
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i]!;
      const b = nodes[j]!;
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let d2 = dx * dx + dy * dy;
      if (d2 < 0.01) {
        dx = ((hash(a.id + b.id) % 100) - 50) / 50;
        dy = 1;
        d2 = dx * dx + dy * dy;
      }
      const f = (16000 * alpha) / Math.max(d2, 400);
      const d = Math.sqrt(d2);
      a.vx -= (dx / d) * f;
      a.vy -= (dy / d) * f;
      b.vx += (dx / d) * f;
      b.vy += (dy / d) * f;
    }
  // Springs along edges.
  for (const e of edges) {
    const a = byId.get(e.source);
    const b = byId.get(e.target);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const k = e.kind === 'clash' ? 0.025 : 0.05;
    const f = (d - REST[e.kind]) * k * alpha;
    a.vx += (dx / d) * f;
    a.vy += (dy / d) * f;
    b.vx -= (dx / d) * f;
    b.vy -= (dy / d) * f;
  }
  // Gravity to the centre, damping, bounds.
  let moved = 0;
  const pad = 46;
  for (const n of nodes) {
    n.vx += (width / 2 - n.x) * 0.006 * alpha;
    n.vy += (height / 2 - n.y) * 0.009 * alpha;
    n.vx *= 0.82;
    n.vy *= 0.82;
    if (n.fixed) {
      n.vx = 0;
      n.vy = 0;
      continue;
    }
    n.x = Math.min(width - pad, Math.max(pad, n.x + n.vx));
    n.y = Math.min(height - pad, Math.max(pad, n.y + n.vy));
    moved += Math.abs(n.vx) + Math.abs(n.vy);
  }
  return moved;
}

/** Run the simulation to rest (used for the first frame and under reduced motion). */
export function settleWeb(web: Web, width: number, height: number, steps = 300): Web {
  for (let s = 0; s < steps; s++) {
    const alpha = 1 - s / steps;
    if (stepWeb(web, width, height, Math.max(0.05, alpha)) < 0.05 && s > 30) break;
  }
  return web;
}

/** Ids of a node and everything one hop from it. */
export function neighbourhood(web: Web, id: string): Set<string> {
  const out = new Set([id]);
  for (const e of web.edges) {
    if (e.source === id) out.add(e.target);
    if (e.target === id) out.add(e.source);
  }
  return out;
}

/** Two-letter initials for a person node. */
export function initials(name: string): string {
  const parts = name
    .replace(/^@/, '')
    .split(/[\s._-]+/)
    .filter(Boolean);
  const s = parts.length > 1 ? parts[0]![0]! + parts[1]![0]! : (parts[0] ?? '?').slice(0, 2);
  return s.toUpperCase();
}

/** A stable accent for a person, from the eight ADS accent pairs. */
export const PERSON_TONES = [
  'blue',
  'purple',
  'teal',
  'magenta',
  'orange',
  'green',
  'yellow',
  'red',
] as const;
export function personTone(name: string): (typeof PERSON_TONES)[number] {
  return PERSON_TONES[hash(name) % PERSON_TONES.length]!;
}
