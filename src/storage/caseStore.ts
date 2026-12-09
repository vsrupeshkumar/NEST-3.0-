/**
 * Tenant-isolated Forge KVS-backed case store.
 *
 * Every key is prefixed with the tenant (CloudId) so cross-tenant reads are
 * structurally impossible. The repository interface is injectable so unit and
 * contract tests can run without Forge storage.
 */

import type { ContradictionStatus } from '../core/types';
import type { ConflictGroup } from '../core/grouping';
export interface CaseRecord {
  caseId: string;
  tenantId: string;
  title: string;
  status: ContradictionStatus;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  findingIds: string[];
  /**
   * Findings in the latest analysis, when more were found than a case keeps
   * (`CASE_FINDING_CAP`). The case stores the most important ones; the rest
   * are counted here, never silently dropped.
   */
  findingCount?: number;
  omittedFindings?: number;
  /**
   * The case's findings grouped into conflicts (0.12.0): one entry per
   * disagreement, however often it was restated. At most CASE_CONFLICT_CAP;
   * `conflictCount` is set when there were more.
   */
  conflicts?: ConflictGroup[];
  conflictCount?: number;
  createdAt: string;
  updatedAt: string;
  owner: string | null;
}

export interface CaseRepository {
  put(record: CaseRecord): Promise<void>;
  get(tenantId: string, caseId: string): Promise<CaseRecord | null>;
  list(tenantId: string): Promise<CaseRecord[]>;
}

const PREFIX = 'case:';

function tenantKey(tenantId: string, caseId: string): string {
  return `${PREFIX}${tenantId}:${caseId}`;
}

/** Structural subset of the real @forge/kvs query builder (verified against @forge/kvs types). */
export interface KvsQueryLike {
  where(property: 'key', condition: { beginsWith?: string; equalTo?: string }): KvsQueryLike;
  cursor(cursor?: string): KvsQueryLike;
  limit(limit?: number): KvsQueryLike;
  getMany<T>(): Promise<{ results: Array<{ key: string; value: T }>; nextCursor?: string }>;
}

export interface KvsLike {
  set(key: string, value: unknown): Promise<unknown>;
  get(key: string): Promise<unknown>;
  delete(key: string): Promise<unknown>;
  query(): KvsQueryLike;
}

export class KvsCaseRepository implements CaseRepository {
  constructor(private readonly kvs: KvsLike) {}

  async put(record: CaseRecord): Promise<void> {
    validateTenant(record.tenantId);
    await this.kvs.set(tenantKey(record.tenantId, record.caseId), record);
  }

  async get(tenantId: string, caseId: string): Promise<CaseRecord | null> {
    validateTenant(tenantId);
    const value = (await this.kvs.get(tenantKey(tenantId, caseId))) as CaseRecord | undefined;
    if (!value) return null;
    // Defense in depth: reject reads whose payload tenant differs from the key tenant.
    if (value.tenantId !== tenantId) return null;
    return value;
  }

  async list(tenantId: string): Promise<CaseRecord[]> {
    validateTenant(tenantId);
    const results: CaseRecord[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.kvs
        .query()
        .where('key', { beginsWith: PREFIX })
        .cursor(cursor)
        .limit(50)
        .getMany<CaseRecord>();
      for (const item of page.results) {
        if (!item.key.startsWith(`${PREFIX}${tenantId}:`)) continue;
        const v = item.value as CaseRecord;
        if (v?.tenantId === tenantId) results.push(v);
      }
      cursor = page.nextCursor;
    } while (cursor);
    return results;
  }
}

function validateTenant(tenantId: string): void {
  if (!tenantId || typeof tenantId !== 'string') {
    throw new Error('valid tenantId required');
  }
}
