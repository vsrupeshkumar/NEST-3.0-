/**
 * Right to erasure across every derived record, not just the knowledge graph.
 *
 * A source (Jira issue, comment or Confluence page) reaches storage through
 * evidence ids. We collect every evidence id that came from the source (from
 * stored findings' provenance and from graph facts), then remove any derived
 * record under a tenant-scoped prefix that quotes the source id or one of
 * those evidence ids: findings, certificates (exact quotes), proposals,
 * precedents, decision traces, knowledge records, drift and room logs, and
 * operating-loop runs and events. Cases lose the erased findings and are
 * removed when empty.
 *
 * The audit ledger is not rewritten (that would break its chain). It stores
 * actor ids, targets, evidence ids and digests, never source text; see
 * docs/PRIVACY_AND_DATA.md for what that means for an erasure request.
 */
import type { Finding } from '../core/types';
import type { OsKvs } from './store';
import { scan } from './store';
import type { Fact } from './kg';

/** Derived, tenant-scoped prefixes that can hold source text or references. */
export const DERIVED_PREFIXES = [
  'finding',
  'cert',
  'proposal',
  'precedent',
  'trace',
  'trace-latest',
  'knowledge',
  'drift',
  'room',
  'osrun',
  'osev',
  'resolution',
] as const;

export interface ErasureReport {
  sourceObjectId: string;
  evidenceIds: number;
  removed: Record<string, number>;
  casesUpdated: number;
  casesRemoved: number;
}

const isFromSource = (id: string, source: string) => id === source || id.startsWith(`${source}:`);

export async function eraseDerived(
  kvs: OsKvs,
  tenantId: string,
  sourceObjectId: string,
  factsBefore: Fact[],
): Promise<ErasureReport> {
  const evidence = new Set<string>();
  for (const f of factsBefore)
    if (isFromSource(f.provenance.sourceObjectId, sourceObjectId)) evidence.add(f.provenance.evidenceId);
  for (const { value: f } of await scan<Finding>(kvs, `finding:${tenantId}:`))
    for (const p of f.provenance ?? [])
      if (isFromSource(p.sourceObjectId, sourceObjectId)) evidence.add(p.evidenceId);

  const needles = [`"${sourceObjectId}"`, `"${sourceObjectId}:`, ...[...evidence].map((e) => `"${e}"`)];
  const mentions = (v: unknown) => {
    const json = JSON.stringify(v);
    return needles.some((n) => json.includes(n));
  };

  const removed: Record<string, number> = {};
  const goneFindings = new Set<string>();
  for (const prefix of DERIVED_PREFIXES) {
    for (const r of await scan<unknown>(kvs, `${prefix}:${tenantId}:`)) {
      if (!mentions(r.value)) continue;
      if (prefix === 'finding') goneFindings.add((r.value as Finding).findingId);
      await kvs.delete(r.key);
      removed[prefix] = (removed[prefix] ?? 0) + 1;
    }
  }

  let casesUpdated = 0;
  let casesRemoved = 0;
  for (const r of await scan<{ findingIds?: string[] }>(kvs, `case:${tenantId}:`)) {
    const ids = r.value.findingIds ?? [];
    const kept = ids.filter((id) => !goneFindings.has(id));
    if (kept.length === ids.length && !mentions(r.value)) continue;
    if (kept.length === 0) {
      await kvs.delete(r.key);
      casesRemoved += 1;
    } else {
      await kvs.set(r.key, { ...r.value, findingIds: kept });
      casesUpdated += 1;
    }
  }
  return { sourceObjectId, evidenceIds: evidence.size, removed, casesUpdated, casesRemoved };
}
