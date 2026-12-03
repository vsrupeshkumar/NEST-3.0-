/**
 * Tenant-isolated Forge KVS storage for collective memory.
 *
 *   precedent:{tenant}:{id}         learned precedents (core/memory.ts)
 *   trace:{tenant}:{traceId}        decision traces (core/trace.ts)
 *   trace-latest:{tenant}:{ISSUE}   latest trace id for an issue
 *   drift:{tenant}:{ISSUE}          context changed since the last analysis
 *   memstats:{tenant}               running token and reuse counters
 *
 * Every key carries the tenant and every read re-checks the payload tenant.
 */
import type { Precedent } from '../core/memory';
import type { DecisionTrace } from '../core/trace';
import type { KvsLike } from './caseStore';

export interface DriftMark {
  tenantId: string;
  issueKey: string;
  changedAt: string;
  event: string;
  by: string | null;
}

export interface MemoryStats {
  tenantId: string;
  analyses: number;
  tokensInScope: number;
  tokensSent: number;
  recalls: number;
  analysesWithRecall: number;
  gapsReported: number;
}

function need(tenantId: string): void {
  if (!tenantId || typeof tenantId !== 'string') throw new Error('valid tenantId required');
}

async function listPrefix<T extends { tenantId: string }>(
  kvs: KvsLike,
  prefix: string,
  tenantId: string,
): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  do {
    const page = await kvs
      .query()
      .where('key', { beginsWith: `${prefix}${tenantId}:` })
      .cursor(cursor)
      .limit(50)
      .getMany<T>();
    for (const item of page.results) {
      if (!item.key.startsWith(`${prefix}${tenantId}:`)) continue;
      if (item.value?.tenantId === tenantId) out.push(item.value);
    }
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

export class KvsMemoryRepository {
  constructor(private readonly kvs: KvsLike) {}

  async putPrecedent(p: Precedent): Promise<void> {
    need(p.tenantId);
    await this.kvs.set(`precedent:${p.tenantId}:${p.id}`, p);
  }

  async listPrecedents(tenantId: string): Promise<Precedent[]> {
    need(tenantId);
    return listPrefix<Precedent>(this.kvs, 'precedent:', tenantId);
  }

  async markRecalled(tenantId: string, ids: string[], at: string): Promise<void> {
    need(tenantId);
    for (const id of new Set(ids)) {
      const p = (await this.kvs.get(`precedent:${tenantId}:${id}`)) as Precedent | undefined;
      if (!p || p.tenantId !== tenantId) continue;
      await this.kvs.set(`precedent:${tenantId}:${id}`, { ...p, recalls: p.recalls + 1, lastRecalledAt: at });
    }
  }

  async putTrace(trace: DecisionTrace): Promise<void> {
    need(trace.tenantId);
    await this.kvs.set(`trace:${trace.tenantId}:${trace.traceId}`, trace);
    await this.kvs.set(`trace-latest:${trace.tenantId}:${trace.issueKey}`, {
      tenantId: trace.tenantId,
      traceId: trace.traceId,
    });
  }

  async getTrace(tenantId: string, traceId: string): Promise<DecisionTrace | null> {
    need(tenantId);
    const t = (await this.kvs.get(`trace:${tenantId}:${traceId}`)) as DecisionTrace | undefined;
    return t && t.tenantId === tenantId ? t : null;
  }

  async latestTrace(tenantId: string, issueKey: string): Promise<DecisionTrace | null> {
    need(tenantId);
    const ptr = (await this.kvs.get(`trace-latest:${tenantId}:${issueKey}`)) as
      { tenantId: string; traceId: string } | undefined;
    if (!ptr || ptr.tenantId !== tenantId) return null;
    return this.getTrace(tenantId, ptr.traceId);
  }

  async markDrift(mark: DriftMark): Promise<void> {
    need(mark.tenantId);
    await this.kvs.set(`drift:${mark.tenantId}:${mark.issueKey}`, mark);
  }

  async getDrift(tenantId: string, issueKey: string): Promise<DriftMark | null> {
    need(tenantId);
    const d = (await this.kvs.get(`drift:${tenantId}:${issueKey}`)) as DriftMark | undefined;
    return d && d.tenantId === tenantId ? d : null;
  }

  async clearDrift(tenantId: string, issueKey: string): Promise<void> {
    need(tenantId);
    await this.kvs.delete(`drift:${tenantId}:${issueKey}`);
  }

  async listDrift(tenantId: string): Promise<DriftMark[]> {
    need(tenantId);
    return listPrefix<DriftMark>(this.kvs, 'drift:', tenantId);
  }

  async stats(tenantId: string): Promise<MemoryStats> {
    need(tenantId);
    const s = (await this.kvs.get(`memstats:${tenantId}`)) as MemoryStats | undefined;
    return s && s.tenantId === tenantId
      ? s
      : {
          tenantId,
          analyses: 0,
          tokensInScope: 0,
          tokensSent: 0,
          recalls: 0,
          analysesWithRecall: 0,
          gapsReported: 0,
        };
  }

  async addStats(
    tenantId: string,
    d: { tokensInScope: number; tokensSent: number; recalls: number; gaps: number },
  ): Promise<MemoryStats> {
    const s = await this.stats(tenantId);
    const next: MemoryStats = {
      ...s,
      analyses: s.analyses + 1,
      tokensInScope: s.tokensInScope + d.tokensInScope,
      tokensSent: s.tokensSent + d.tokensSent,
      recalls: s.recalls + d.recalls,
      analysesWithRecall: s.analysesWithRecall + (d.recalls > 0 ? 1 : 0),
      gapsReported: s.gapsReported + d.gaps,
    };
    await this.kvs.set(`memstats:${tenantId}`, next);
    return next;
  }
}
