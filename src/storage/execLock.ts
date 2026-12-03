/**
 * Execution claim lock (B-06).
 *
 * Forge KVS offers conditional writes only for custom entities, so this is a
 * claim-then-verify lock on a plain key: refuse if another unexpired claim
 * exists, write our claim, read it back, and proceed only if it is still ours.
 * Together with the executed-digest check it shrinks the double-execution
 * window to two claims landing between each other's write and read-back. The
 * claim expires so a crashed execution never blocks a proposal forever.
 */
export interface LockKvs {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<unknown>;
  delete(key: string): Promise<unknown>;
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

export async function claimExecution(
  kvs: LockKvs,
  tenantId: string,
  proposalId: string,
  holder: string,
  now: () => number = Date.now,
  nonce: string = crypto.randomUUID(),
): Promise<ClaimResult> {
  const key = `execlock:${tenantId}:${proposalId}`;
  const held = (await kvs.get(key)) as Claim | undefined;
  if (held && held.tenantId === tenantId && held.expiresAt > now() && held.nonce !== nonce) {
    return { ok: false, heldBy: held.holder, retryAfterSeconds: Math.ceil((held.expiresAt - now()) / 1000) };
  }
  const mine: Claim = { tenantId, nonce, holder, expiresAt: now() + EXEC_LOCK_TTL_MS };
  await kvs.set(key, mine);
  const check = (await kvs.get(key)) as Claim | undefined;
  if (!check || check.nonce !== nonce) {
    return {
      ok: false,
      heldBy: check?.holder ?? 'unknown',
      retryAfterSeconds: Math.ceil(EXEC_LOCK_TTL_MS / 1000),
    };
  }
  return {
    ok: true,
    release: async () => {
      const cur = (await kvs.get(key)) as Claim | undefined;
      if (cur?.nonce === nonce) await kvs.delete(key);
    },
  };
}
