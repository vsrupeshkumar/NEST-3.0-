/**
 * Resolution store (0.10.0): re-hearing certificates per ruling proposal, the
 * per-issue index of rulings, and the tenant's read-back ruling notices.
 *
 * Keys are tenant-prefixed:
 *   resolution:{tenant}:{proposalId}  → { issueKey, history[], due, dueSince }
 *   rulings:{tenant}:{issueKey}       → proposal ids of rulings on that issue
 *   notices:{tenant}                  → NoticeRecord[] (authenticates notices)
 */
import type { ResolutionCertificate } from '../core/rehearing';
import type { NoticeRecord } from '../core/ruling';
import type { KvsLike } from './caseStore';

export interface ResolutionRecord {
  proposalId: string;
  issueKey: string;
  /** Oldest first; capped. */
  history: ResolutionCertificate[];
  /** A source on the issue changed since the last hearing. */
  due: boolean;
  dueSince: string | null;
}

const HISTORY_CAP = 20;
const NOTICE_CAP = 500;

function tenantOk(tenantId: string): void {
  if (!tenantId || tenantId.includes(':')) throw new Error('invalid tenant id');
}

export class KvsResolutionStore {
  constructor(private readonly kvs: KvsLike) {}

  async get(tenantId: string, proposalId: string): Promise<ResolutionRecord | null> {
    tenantOk(tenantId);
    const v = (await this.kvs.get(`resolution:${tenantId}:${proposalId}`)) as ResolutionRecord | undefined;
    return v && v.proposalId === proposalId ? v : null;
  }

  async append(tenantId: string, cert: ResolutionCertificate): Promise<ResolutionRecord> {
    tenantOk(tenantId);
    if (cert.tenantId !== tenantId) throw new Error('certificate tenant mismatch');
    const prev = await this.get(tenantId, cert.proposalId);
    const record: ResolutionRecord = {
      proposalId: cert.proposalId,
      issueKey: cert.issueKey,
      history: [...(prev?.history ?? []), cert].slice(-HISTORY_CAP),
      due: false,
      dueSince: null,
    };
    await this.kvs.set(`resolution:${tenantId}:${cert.proposalId}`, record);
    return record;
  }

  async rulingsOn(tenantId: string, issueKey: string): Promise<string[]> {
    tenantOk(tenantId);
    const v = await this.kvs.get(`rulings:${tenantId}:${issueKey}`);
    return Array.isArray(v) ? (v as string[]) : [];
  }

  async index(tenantId: string, issueKey: string, proposalId: string): Promise<void> {
    const ids = await this.rulingsOn(tenantId, issueKey);
    if (!ids.includes(proposalId))
      await this.kvs.set(`rulings:${tenantId}:${issueKey}`, [...ids, proposalId]);
  }

  /** Mark every heard ruling on an issue as due for a new hearing. Returns how many. */
  async markDue(tenantId: string, issueKey: string, now: Date): Promise<number> {
    let n = 0;
    for (const id of await this.rulingsOn(tenantId, issueKey)) {
      const rec = await this.get(tenantId, id);
      if (!rec || rec.due) continue;
      await this.kvs.set(`resolution:${tenantId}:${id}`, { ...rec, due: true, dueSince: now.toISOString() });
      n++;
    }
    return n;
  }

  async notices(tenantId: string): Promise<NoticeRecord[]> {
    tenantOk(tenantId);
    const v = await this.kvs.get(`notices:${tenantId}`);
    return Array.isArray(v) ? (v as NoticeRecord[]) : [];
  }

  async addNotice(tenantId: string, record: NoticeRecord): Promise<void> {
    const all = (await this.notices(tenantId)).filter((r) => r.proposalId !== record.proposalId);
    await this.kvs.set(`notices:${tenantId}`, [...all, record].slice(-NOTICE_CAP));
  }
}
