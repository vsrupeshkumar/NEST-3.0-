/**
 * Tenant-isolated Forge KVS storage for Decision Experiments, Knowledge
 * Continuity and Case Rooms.
 *
 *   experiment:{tenant}:{id}     experiment (contract, digest, state, binding, decision)
 *   expobs:{tenant}:{id}         latest observations + who recorded them
 *   knowledge:{tenant}:{ISSUE}   knowledge events from the last read of that issue
 *   room:{tenant}:{id}           sealed room log and motions
 *
 * Every key carries the tenant and every read re-checks the payload tenant.
 */
import type { Experiment, Observations } from '../core/experiments';
import type { KnowledgeEvent } from '../core/continuity';
import type { Room } from '../core/room';
import type { KvsLike } from './caseStore';

export interface StoredObservations {
  tenantId: string;
  experimentId: string;
  observations: Observations;
  recordedBy: string;
  recordedAt: string;
  /** Where the counts came from. Manual entries are labeled as such everywhere. */
  source: 'manual_entry' | 'flag_provider' | 'simulated';
}

export interface KnowledgeSnapshot {
  tenantId: string;
  issueKey: string;
  events: KnowledgeEvent[];
  updatedAt: string;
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

async function getChecked<T extends { tenantId: string }>(
  kvs: KvsLike,
  key: string,
  tenantId: string,
): Promise<T | null> {
  const v = (await kvs.get(key)) as T | undefined;
  return v && v.tenantId === tenantId ? v : null;
}

export class KvsLabRepository {
  constructor(private readonly kvs: KvsLike) {}

  async putExperiment(e: Experiment): Promise<void> {
    need(e.tenantId);
    await this.kvs.set(`experiment:${e.tenantId}:${e.id}`, e);
  }
  async getExperiment(tenantId: string, id: string): Promise<Experiment | null> {
    need(tenantId);
    return getChecked<Experiment>(this.kvs, `experiment:${tenantId}:${id}`, tenantId);
  }
  async listExperiments(tenantId: string): Promise<Experiment[]> {
    need(tenantId);
    return listPrefix<Experiment>(this.kvs, 'experiment:', tenantId);
  }

  async putObservations(o: StoredObservations): Promise<void> {
    need(o.tenantId);
    await this.kvs.set(`expobs:${o.tenantId}:${o.experimentId}`, o);
  }
  async getObservations(tenantId: string, id: string): Promise<StoredObservations | null> {
    need(tenantId);
    return getChecked<StoredObservations>(this.kvs, `expobs:${tenantId}:${id}`, tenantId);
  }

  async putKnowledge(s: KnowledgeSnapshot): Promise<void> {
    need(s.tenantId);
    await this.kvs.set(`knowledge:${s.tenantId}:${s.issueKey}`, s);
  }
  async listKnowledge(tenantId: string): Promise<KnowledgeSnapshot[]> {
    need(tenantId);
    return listPrefix<KnowledgeSnapshot>(this.kvs, 'knowledge:', tenantId);
  }

  async putRoom(r: Room): Promise<void> {
    need(r.tenantId);
    await this.kvs.set(`room:${r.tenantId}:${r.id}`, r);
  }
  async getRoom(tenantId: string, id: string): Promise<Room | null> {
    need(tenantId);
    return getChecked<Room>(this.kvs, `room:${tenantId}:${id}`, tenantId);
  }
}
