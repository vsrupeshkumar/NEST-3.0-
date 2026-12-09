/**
 * Batched Forge KVS access (0.11.0). Forge KVS offers batchSet / batchGet;
 * one call per key is far too slow for large analyses. Clients without
 * batching (test fakes, older SDKs) fall back to one call per key.
 */
import type { KvsLike } from './caseStore';

/** Items per KVS batch call; below Forge's per-batch limit. */
export const KVS_BATCH_SIZE = 20;

interface BatchKvs {
  batchSet?(items: Array<{ key: string; value: unknown }>): Promise<{
    successfulKeys?: Array<{ key: string }>;
    failedKeys?: Array<{ key: string }>;
  }>;
  batchGet?(items: Array<{ key: string }>): Promise<{
    successfulKeys?: Array<{ key: string; value: unknown }>;
    failedKeys?: Array<{ key: string }>;
  }>;
}

/**
 * Write many keys in batches when the client supports it; any key a batch
 * reports as failed is written again on its own. Clients without batching
 * (test fakes, older SDKs) are written key by key.
 */
export async function setMany(
  kvsClient: KvsLike,
  items: Array<{ key: string; value: unknown }>,
): Promise<void> {
  const batch = (kvsClient as KvsLike & BatchKvs).batchSet?.bind(kvsClient);
  if (!batch) {
    for (const it of items) await kvsClient.set(it.key, it.value);
    return;
  }
  for (let i = 0; i < items.length; i += KVS_BATCH_SIZE) {
    const chunk = items.slice(i, i + KVS_BATCH_SIZE);
    const res = await batch(chunk);
    const failed = new Set((res?.failedKeys ?? []).map((f) => f.key));
    for (const it of chunk) if (failed.has(it.key)) await kvsClient.set(it.key, it.value);
  }
}

/** Read many keys in batches when supported; missing keys are absent from the map. */
export async function getMany(kvsClient: KvsLike, keys: string[]): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  const batch = (kvsClient as KvsLike & BatchKvs).batchGet?.bind(kvsClient);
  if (!batch) {
    for (const key of keys) {
      const v = await kvsClient.get(key);
      if (v !== undefined && v !== null) out.set(key, v);
    }
    return out;
  }
  for (let i = 0; i < keys.length; i += KVS_BATCH_SIZE) {
    const chunk = keys.slice(i, i + KVS_BATCH_SIZE);
    const res = await batch(chunk.map((key) => ({ key })));
    for (const r of res?.successfulKeys ?? []) out.set(r.key, r.value);
    for (const f of res?.failedKeys ?? []) {
      const v = await kvsClient.get(f.key);
      if (v !== undefined && v !== null) out.set(f.key, v);
    }
  }
  return out;
}
