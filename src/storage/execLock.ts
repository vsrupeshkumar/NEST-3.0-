/**
 * Execution claim lock.
 *
 * Atomic on Forge: a claim is created with `keyPolicy: 'FAIL_IF_EXISTS'`
 * (create-if-absent, enforced by the store) and a TTL, so two concurrent
 * claimants cannot both win. An expired claim the store has not yet purged is
 * taken over by atomically creating a takeover marker named after that claim's
 * nonce: only one contender can create it, so only one replaces the claim.
 * A read-back check stays as a second layer for stores without key policies.
 */
export interface LockKvs {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, options?: LockSetOptions): Promise<unknown>;
  delete(key: string): Promise<unknown>;
}

export interface LockSetOptions {
  keyPolicy?: 'FAIL_IF_EXISTS' | 'OVERRIDE';
  ttl?: { value: number; unit: 'SECONDS' };
}

interface Claim {
  tenantId: string;
  nonce: string;
  holder: string;
  expiresAt: number;
}

export type ClaimResult =
  { ok: true; release: () => Promise<void> } | { ok: false; heldBy: string; retryAfterSeconds: number };

export const EXEC_LOCK_TTL_MS = 120_000;
const TTL = { value: Math.ceil(EXEC_LOCK_TTL_MS / 1000), unit: 'SECONDS' as const };

/** Create-if-absent. False when the key exists (or the store refused the write). */
async function createIfAbsent(kvs: LockKvs, key: string, value: unknown): Promise<boolean> {
  try {
    await kvs.set(key, value, { keyPolicy: 'FAIL_IF_EXISTS', ttl: TTL });
    return true;
  } catch {
    return false;
  }
}

export async function claimExecution(
  kvs: LockKvs,
  tenantId: string,
  proposalId: string,
  holder: string,
  now: () => number = Date.now,
  nonce: string = crypto.randomUUID(),
): Promise<ClaimResult> {
  const key = `execlock:${tenantId}:${proposalId}`;
  const mine: Claim = { tenantId, nonce, holder, expiresAt: now() + EXEC_LOCK_TTL_MS };
  const busy = (c: Claim | undefined): ClaimResult => ({
    ok: false,
    heldBy: c?.holder ?? 'unknown',
    retryAfterSeconds: Math.max(1, Math.ceil(((c?.expiresAt ?? now() + EXEC_LOCK_TTL_MS) - now()) / 1000)),
  });

  if (!(await createIfAbsent(kvs, key, mine))) {
    const held = (await kvs.get(key)) as Claim | undefined;
    if (held && held.nonce === nonce) {
      // Re-entrant: our own claim.
    } else if (held && held.expiresAt > now()) {
      return busy(held);
    } else {
      // Expired (or vanished) claim: exactly one contender may take it over.
      const marker = `${key}:takeover:${held?.nonce ?? 'none'}`;
      if (!(await createIfAbsent(kvs, marker, { by: nonce }))) return busy(held);
      await kvs.set(key, mine);
    }
  }
  const check = (await kvs.get(key)) as Claim | undefined;
  if (!check || check.nonce !== nonce) return busy(check);
  return {
    ok: true,
    release: async () => {
      const cur = (await kvs.get(key)) as Claim | undefined;
      if (cur?.nonce === nonce) await kvs.delete(key);
    },
  };
}
