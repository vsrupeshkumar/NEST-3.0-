/**
 * SHA-256 content digests.
 *
 * On Node (the Forge runtime, tests) the hash is computed synchronously with
 * node:crypto, reached through process.getBuiltinModule so that the browser
 * bundle never imports it. In the browser it uses Web Crypto. Both hash the
 * UTF-8 bytes of the input, so the digests are identical.
 *
 * Synchronous hashing matters for determinism: Web Crypto finishes on Node's
 * thread pool, so concurrent steps that each await a digest resumed in a
 * varying order, and with injected clocks a run was not reproducible.
 */
type NodeHash = { update(data: string, enc: 'utf8'): NodeHash; digest(enc: 'hex'): string };
type NodeCrypto = { createHash(alg: 'sha256'): NodeHash };
const nodeCrypto = (
  globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }
).process?.getBuiltinModule?.('node:crypto') as NodeCrypto | undefined;

export async function sha256Hex(input: string): Promise<string> {
  if (nodeCrypto) return nodeCrypto.createHash('sha256').update(input, 'utf8').digest('hex');
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Digest of a structured payload; key order is normalized for stability. */
export async function digestPayload(payload: unknown): Promise<string> {
  return sha256Hex(JSON.stringify(payload, canonicalReplacer));
}

function canonicalReplacer(_key: string, value: unknown): unknown {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, k) => {
        acc[k] = (value as Record<string, unknown>)[k];
        return acc;
      }, {});
  }
  return value;
}
