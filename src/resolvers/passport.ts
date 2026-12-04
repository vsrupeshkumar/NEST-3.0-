/**
 * Forge wiring for the Context Passport.
 *
 *  - `draftPassport` returns a draft for a person to review. Before anything
 *    is drafted, every source in the stored snapshot is re-checked AS THE
 *    REQUESTER: whoever ran the analysis may have seen more than whoever now
 *    asks for the handoff. Unreadable sources are withheld (fail closed).
 *  - `sealPassport` re-drafts on the server from stored state, applies the
 *    review (audience, exclusions, note) and seals it. The client never
 *    hands in a body to be sealed. The ledger records the seal, not the text.
 *
 * Nothing is sent anywhere: the sealed passport goes back to the person who
 * asked, who downloads or copies it.
 */
import { kvs } from '@forge/kvs';
import type Resolver from '@forge/resolver';
import { isValidFinding } from '../core/findingValidation';
import type { Finding } from '../core/types';
import { draftPassportFor, sealPassportFor, type PassportDeps } from '../memory/passport';
import { KvsAuditRepository, type AuditSinkLike } from '../storage/auditStore';
import { KvsCaseRepository, type KvsLike } from '../storage/caseStore';
import { KvsProposalRepository } from '../storage/proposalStore';
import type { OsKvs } from '../os/store';
import { readableSourceIds } from './os';
/** Kept in step with healthCore's reported version. */
const version = '0.1.0';

type Ctx = { payload?: unknown; context?: { cloudId?: string; accountId?: string } };

export function forgePassportDeps(store: KvsLike, readable?: (id: string) => Promise<boolean>): PassportDeps {
  return {
    kvs: store,
    async findings(tenantId, issueKey) {
      const record = await new KvsCaseRepository(store).get(tenantId, `case-${issueKey.toLowerCase()}`);
      if (!record) return [];
      const out: Finding[] = [];
      for (const id of record.findingIds) {
        const f = await store.get(`finding:${tenantId}:${id}`);
        if (isValidFinding(f) && f.tenantId === tenantId) out.push(f);
      }
      return out;
    },
    async proposals(tenantId, issueKey) {
      const caseId = `case-${issueKey.toLowerCase()}`;
      return (await new KvsProposalRepository(store).list(tenantId))
        .filter((p) => p.caseId === caseId)
        .map((p) => ({
          id: p.id,
          state: p.state,
          operation: p.operation,
          expectedChange: p.expectedChange,
          verification: p.verification ?? null,
        }));
    },
    async canRead(tenantId, _userId, evidence) {
      const ok = await readableSourceIds(
        store as unknown as OsKvs,
        tenantId,
        evidence.map((e) => e.sourceObjectId),
        readable,
      );
      return new Set(evidence.filter((e) => ok.has(e.sourceObjectId)).map((e) => e.id));
    },
    audit: new KvsAuditRepository(store as unknown as AuditSinkLike),
    engineVersion: version,
  };
}

export function registerPassportResolvers(resolver: Resolver): void {
  const deps = () => forgePassportDeps(kvs as unknown as KvsLike);
  resolver.define('draftPassport', async (ctx: unknown) => {
    const c = ctx as Ctx;
    if (!c.context?.cloudId || !c.context.accountId)
      return { status: 'UNAUTHENTICATED', error: 'tenant context missing' };
    return draftPassportFor(deps(), c.context.cloudId, c.context.accountId, c.payload);
  });
  resolver.define('sealPassport', async (ctx: unknown) => {
    const c = ctx as Ctx;
    if (!c.context?.cloudId || !c.context.accountId)
      return { status: 'UNAUTHENTICATED', error: 'tenant context missing' };
    return sealPassportFor(deps(), c.context.cloudId, c.context.accountId, c.payload);
  });
}
