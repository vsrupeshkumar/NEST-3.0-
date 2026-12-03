/**
 * KVS-backed audit event repository. Keys are tenant-prefixed so cross-tenant
 * reads are structurally impossible; the digest chain is verified on read.
 */
import type { AuditEvent } from '../core/types';
import { orderAuditEvents } from '../audit/auditLog';

export interface AuditSinkLike {
  set(key: string, value: unknown): Promise<unknown>;
  get(key: string): Promise<unknown>;
  delete?(key: string): Promise<unknown>;
  query(): {
    where(
      property: 'key',
      condition: { beginsWith?: string; equalTo?: string },
    ): {
      cursor(cursor?: string): {
        limit(limit: number): {
          // Real @forge/kvs: limit() returns the builder; results come from
          // getMany(). The builder itself is NOT awaitable.
          getMany<T = unknown>(): Promise<{
            results: Array<{ key: string; value: T }>;
            nextCursor?: string;
          }>;
        };
      };
    };
  };
}

const PREFIX = 'audit:';
/** Tail pointer: last event + chain length. Not under PREFIX, so readAll never sees it. */
const TAIL = 'audit-tail:';

interface TailRecord {
  tenantId: string;
  event: AuditEvent;
  count: number;
}

/**
 * KVS-backed audit event repository. Keys are tenant-prefixed so cross-tenant
 * reads are structurally impossible; the digest chain is verified on read.
 *
 * Chain building lives in `audit/auditLog.recordAuditEvent`; `append` stores
 * the event exactly as given (single source of truth for chain digests).
 */
export class KvsAuditRepository {
  constructor(private readonly kvs: AuditSinkLike) {}

  async append(event: AuditEvent, count?: number): Promise<void> {
    await this.kvs.set(`${PREFIX}${event.tenantId}:${event.id}`, event);
    if (count === undefined) return;
    try {
      await this.kvs.set(`${TAIL}${event.tenantId}`, {
        tenantId: event.tenantId,
        event,
        count,
      } satisfies TailRecord);
    } catch (err) {
      // A stale pointer would fork the chain; drop it so the next write
      // falls back to reading the full chain, then surface the failure.
      await this.kvs.delete?.(`${TAIL}${event.tenantId}`).catch(() => undefined);
      throw err;
    }
  }

  async readTail(tenantId: string): Promise<{ event: AuditEvent; count: number } | null> {
    validateTenant(tenantId);
    const t = (await this.kvs.get(`${TAIL}${tenantId}`)) as TailRecord | undefined;
    if (!t || t.tenantId !== tenantId || t.event?.tenantId !== tenantId || !Number.isInteger(t.count))
      return null;
    // The pointer must name an event that is really stored; otherwise rebuild from the chain.
    const stored = (await this.kvs.get(`${PREFIX}${tenantId}:${t.event.id}`)) as AuditEvent | undefined;
    return stored && stored.id === t.event.id ? { event: stored, count: t.count } : null;
  }

  async readAll(tenantId: string): Promise<AuditEvent[]> {
    validateTenant(tenantId);
    const results: AuditEvent[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.kvs
        .query()
        .where('key', { beginsWith: `${PREFIX}${tenantId}:` })
        .cursor(cursor)
        .limit(50)
        .getMany<AuditEvent>();
      for (const item of page.results) {
        const v = item.value as AuditEvent | undefined;
        if (v?.tenantId === tenantId) results.push(v);
      }
      cursor = page.nextCursor;
    } while (cursor);
    // KVS query order is not guaranteed; chain logic needs a stable order.
    return orderAuditEvents(results);
  }
}

function validateTenant(tenantId: string): void {
  if (!tenantId || typeof tenantId !== 'string') {
    throw new Error('valid tenantId required');
  }
}
