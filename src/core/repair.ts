/**
 * Minimal consistency repair.
 *
 * Open verified contradictions form a graph: each statement is a node, each
 * contradiction an edge between the two statements it opposes. Making the
 * record consistent means correcting, for every edge, at least one of its two
 * statements: a vertex cover. The cheapest such set is a minimum-weight
 * vertex cover, which is NP-hard in general, so:
 *
 *  - each connected component is solved exactly by branch-and-bound, pruned
 *    with an LP-dual lower bound, within a search budget;
 *  - if the budget runs out, the best cover found is returned with
 *    `optimal: false` and a proven lower bound, so the gap is reported, never
 *    hidden. The starting solution is the pricing 2-approximation.
 *
 * Weights encode how costly a correction is: a stray comment is cheap to
 * correct, a decision page or a recorded experiment decision is expensive.
 */
import type { Finding } from './types';

export interface RepairNode {
  id: string;
  evidenceId: string;
  statement: string;
  sourceSystem: string;
  sourceObjectId: string;
  weight: number;
  /** Why the weight is what it is. */
  weightReason: string;
}

export interface RepairEdge {
  findingId: string;
  a: string;
  b: string;
}

export interface RepairPlan {
  nodes: number;
  edges: number;
  components: number;
  /** Statements to correct, cheapest first in reading order. */
  fix: Array<RepairNode & { resolves: string[] }>;
  cost: number;
  /** Proven lower bound on any repair's cost. Equals cost when optimal. */
  lowerBound: number;
  optimal: boolean;
  /** Cost of the naive plan: correct one side of every contradiction separately. */
  naiveCost: number;
  searchNodes: number;
}

export const SOURCE_WEIGHTS = {
  comment: 1,
  issue: 2,
  page: 3,
  experiment: 5,
} as const;

export function weightFor(sourceSystem: string, sourceObjectId: string): { weight: number; reason: string } {
  if (sourceSystem === 'manual' && sourceObjectId.startsWith('experiment:'))
    return { weight: SOURCE_WEIGHTS.experiment, reason: 'recorded experiment decision' };
  if (sourceSystem === 'confluence') return { weight: SOURCE_WEIGHTS.page, reason: 'Confluence page' };
  if (/:comment:/.test(sourceObjectId)) return { weight: SOURCE_WEIGHTS.comment, reason: 'Jira comment' };
  return { weight: SOURCE_WEIGHTS.issue, reason: 'issue description or field' };
}

/** Build the contradiction graph from findings. Only VERIFIED findings are edges. */
export function contradictionGraph(findings: Finding[]): { nodes: RepairNode[]; edges: RepairEdge[] } {
  const nodes = new Map<string, RepairNode>();
  const edges: RepairEdge[] = [];
  for (const f of findings) {
    if (f.status !== 'VERIFIED_CONTRADICTION' || f.competingClaims.length !== 2) continue;
    const ids: string[] = [];
    for (const c of f.competingClaims) {
      const id = `${c.evidenceId}::${c.statement}`;
      if (!nodes.has(id)) {
        const prov = f.provenance.find((p) => p.evidenceId === c.evidenceId);
        const sourceSystem = prov?.sourceSystem ?? 'jira';
        const sourceObjectId = prov?.sourceObjectId ?? c.evidenceId;
        const w = weightFor(sourceSystem, sourceObjectId);
        nodes.set(id, {
          id,
          evidenceId: c.evidenceId,
          statement: c.statement,
          sourceSystem,
          sourceObjectId,
          weight: w.weight,
          weightReason: w.reason,
        });
      }
      ids.push(id);
    }
    if (ids[0] === ids[1]) continue;
    // Several findings between the same two statements are one edge for the cover.
    if (edges.some((e) => (e.a === ids[0] && e.b === ids[1]) || (e.a === ids[1] && e.b === ids[0]))) {
      edges.find(
        (e) => (e.a === ids[0] && e.b === ids[1]) || (e.a === ids[1] && e.b === ids[0]),
      )!.findingId += `,${f.findingId}`;
      continue;
    }
    edges.push({ findingId: f.findingId, a: ids[0]!, b: ids[1]! });
  }
  return { nodes: [...nodes.values()], edges };
}

type Edge = [number, number];

/** LP-dual lower bound by edge pricing; also yields the 2-approximate cover. */
function pricing(w: number[], edges: Edge[]): { bound: number; cover: Set<number> } {
  const residual = [...w];
  let bound = 0;
  for (const [u, v] of edges) {
    const p = Math.min(residual[u]!, residual[v]!);
    residual[u]! -= p;
    residual[v]! -= p;
    bound += p;
  }
  const cover = new Set<number>();
  for (const [u, v] of edges) {
    if (cover.has(u) || cover.has(v)) continue;
    cover.add(residual[u]! <= residual[v]! ? u : v);
  }
  return { bound, cover };
}

const costOf = (w: number[], s: Iterable<number>) => [...s].reduce((t, i) => t + w[i]!, 0);

/** Exact weighted vertex cover of one component by branch-and-bound. */
export function solveCover(
  weights: number[],
  edges: Edge[],
  budget = 200_000,
): { cover: number[]; cost: number; lowerBound: number; optimal: boolean; searchNodes: number } {
  const root = pricing(weights, edges);
  let best = new Set(root.cover);
  let bestCost = costOf(weights, best);
  let searchNodes = 0;
  let exhausted = false;

  const recurse = (remaining: Edge[], chosen: Set<number>, cost: number) => {
    if (exhausted) return;
    if (++searchNodes > budget) {
      exhausted = true;
      return;
    }
    if (remaining.length === 0) {
      if (cost < bestCost - 1e-12) {
        bestCost = cost;
        best = new Set(chosen);
      }
      return;
    }
    if (cost + pricing(weights, remaining).bound >= bestCost - 1e-12) return;

    const degree = new Map<number, number>();
    for (const [u, v] of remaining) {
      degree.set(u, (degree.get(u) ?? 0) + 1);
      degree.set(v, (degree.get(v) ?? 0) + 1);
    }
    let pivot = remaining[0]![0];
    for (const [n, d] of degree)
      if (d > degree.get(pivot)! || (d === degree.get(pivot) && n < pivot)) pivot = n;

    // Branch 1: correct the pivot statement.
    chosen.add(pivot);
    recurse(
      remaining.filter(([u, v]) => u !== pivot && v !== pivot),
      chosen,
      cost + weights[pivot]!,
    );
    chosen.delete(pivot);

    // Branch 2: keep the pivot, so every statement it contradicts must be corrected.
    const nbrs = new Set<number>();
    for (const [u, v] of remaining) {
      if (u === pivot) nbrs.add(v);
      else if (v === pivot) nbrs.add(u);
    }
    const added = [...nbrs].filter((n) => !chosen.has(n));
    for (const n of added) chosen.add(n);
    recurse(
      remaining.filter(([u, v]) => !nbrs.has(u) && !nbrs.has(v)),
      chosen,
      cost + costOf(weights, added),
    );
    for (const n of added) chosen.delete(n);
  };
  recurse(edges, new Set(), 0);

  return {
    cover: [...best].sort((x, y) => x - y),
    cost: bestCost,
    lowerBound: exhausted ? Math.min(bestCost, root.bound) : bestCost,
    optimal: !exhausted,
    searchNodes,
  };
}

/** Plan the cheapest set of statements whose correction resolves every open verified contradiction. */
export function planRepair(findings: Finding[], budget = 200_000): RepairPlan {
  const { nodes, edges } = contradictionGraph(findings);
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const weights = nodes.map((n) => n.weight);
  const allEdges: Edge[] = edges.map((e) => [index.get(e.a)!, index.get(e.b)!]);

  // Connected components (union-find) are solved independently.
  const parent = nodes.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)));
  for (const [u, v] of allEdges) parent[find(u)] = find(v);
  const groups = new Map<number, Edge[]>();
  for (const e of allEdges) {
    const r = find(e[0]);
    groups.set(r, [...(groups.get(r) ?? []), e]);
  }

  const chosen: number[] = [];
  let cost = 0;
  let lowerBound = 0;
  let optimal = true;
  let searchNodes = 0;
  for (const compEdges of groups.values()) {
    const r = solveCover(weights, compEdges, budget);
    chosen.push(...r.cover);
    cost += r.cost;
    lowerBound += r.lowerBound;
    optimal &&= r.optimal;
    searchNodes += r.searchNodes;
  }

  const fix = chosen
    .map((i) => nodes[i]!)
    .map((n) => ({
      ...n,
      resolves: edges.filter((e) => e.a === n.id || e.b === n.id).flatMap((e) => e.findingId.split(',')),
    }))
    .sort((x, y) => x.weight - y.weight || x.id.localeCompare(y.id));

  return {
    nodes: nodes.length,
    edges: edges.length,
    components: groups.size,
    fix,
    cost,
    lowerBound,
    optimal,
    naiveCost: edges.reduce((t, e) => t + Math.min(weights[index.get(e.a)!]!, weights[index.get(e.b)!]!), 0),
    searchNodes,
  };
}
