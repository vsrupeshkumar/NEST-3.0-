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
 *  - Every sealed passport is signed with the installation's ECDSA P-256
 *    key, kept in Forge secret storage (encrypted at rest, never returned).
 *    `passportSigningKey` shows the sender the key's fingerprint, so a reader
 *    can confirm it once and trust the signature from then on.
 *
 * Nothing is sent anywhere: the sealed passport goes back to the person who
 * asked, who downloads or copies it.
 */
import { kvs } from '@forge/kvs';
import type Resolver from '@forge/resolver';
import { isValidFinding } from '../core/findingValidation';
import type { Finding } from '../core/types';
import { draftPassportFor, sealPassportFor, type PassportDeps } from '../memory/passport';
import { siteRefOf } from '../core/passport';
import { APP_VERSION } from '../core/version';
import {
  exportSigningKey,
  formatFingerprint,
  generateSigningKey,
  importSigningKey,
  isStoredSigningKey,
  keyFingerprint,
  type SigningKey,
} from '../core/passportSignature';
import { KvsAuditRepository, type AuditSinkLike } from '../storage/auditStore';
import { KvsCaseRepository, type KvsLike } from '../storage/caseStore';
import { KvsProposalRepository } from '../storage/proposalStore';
import type { OsKvs } from '../os/store';
import { readableSourceIds } from './os';
const version = APP_VERSION;

/** The slice of Forge secret storage the signing key needs. */
export interface SecretStore {
  getSecret(key: string): Promise<unknown>;
  setSecret(key: string, value: unknown, options: { keyPolicy: 'FAIL_IF_EXISTS' }): Promise<unknown>;
}

const signingKeyName = (tenantId: string) => `passport-signing-key:${tenantId}`;

/**
 * The installation's signing key, created on first use. Two first uses at
 * once cannot leave two keys: the write fails if a key already exists, and the
 * loser signs with the winner's key. A stored value that is not a valid key is
 * never overwritten; signing is then unavailable and passports say "unsigned".
 */
export async function installationSigningKey(
  secrets: SecretStore,
  tenantId: string,
  now: () => Date = () => new Date(),
): Promise<SigningKey> {
  const name = signingKeyName(tenantId);
  const existing = await secrets.getSecret(name);
  if (isStoredSigningKey(existing)) return importSigningKey(existing);
  if (existing !== undefined && existing !== null) throw new Error('stored signing key is not usable');
  const stored = await exportSigningKey(await generateSigningKey(true), now());
  try {
    await secrets.setSecret(name, stored, { keyPolicy: 'FAIL_IF_EXISTS' });
    return importSigningKey(stored);
  } catch {
    const winner = await secrets.getSecret(name);
    if (isStoredSigningKey(winner)) return importSigningKey(winner);
    throw new Error('signing key unavailable');
  }
}

/** How a passport names the installation that signed it (no cloud id). */
export async function installationLabel(tenantId: string): Promise<string> {
  return `ContextCourt installation ${await siteRefOf(tenantId)}`;
}

const forgeSecrets = kvs as unknown as SecretStore;

type Ctx = { payload?: unknown; context?: { cloudId?: string; accountId?: string } };

export function forgePassportDeps(
  store: KvsLike,
  readable?: (id: string) => Promise<boolean>,
  secrets: SecretStore = forgeSecrets,
): PassportDeps {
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
    signer: async (tenantId) => ({
      key: await installationSigningKey(secrets, tenantId),
      label: await installationLabel(tenantId),
    }),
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
  // The public half only: what a sender reads out to a recipient once.
  resolver.define('passportSigningKey', async (ctx: unknown) => {
    const c = ctx as Ctx;
    if (!c.context?.cloudId || !c.context.accountId)
      return { status: 'UNAUTHENTICATED', error: 'tenant context missing' };
    const key = await installationSigningKey(forgeSecrets, c.context.cloudId);
    const fingerprint = await keyFingerprint(key.publicKey);
    return {
      status: 'OK',
      label: await installationLabel(c.context.cloudId),
      publicKey: key.publicKey,
      fingerprint,
      display: formatFingerprint(fingerprint),
    };
  });
}
