/** Storage helpers shared by the operating loop. Everything sits on the project's `KvsLike`. */
import type { KvsLike } from '../storage/caseStore';
import type { AuditSinkLike } from '../storage/auditStore';

export type OsKvs = KvsLike & AuditSinkLike;

/** All values under a key prefix (paged). */
export async function scan<T>(kvs: KvsLike, prefix: string): Promise<Array<{ key: string; value: T }>> {
  const out: Array<{ key: string; value: T }> = [];
  let cursor: string | undefined;
  do {
    const page = await kvs
      .query()
      .where('key', { beginsWith: prefix })
      .cursor(cursor)
      .limit(100)
      .getMany<T>();
    for (const r of page.results) if (r.value !== undefined && r.value !== null) out.push(r);
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

/** Key-safe id fragment. */
export function keyPart(s: string): string {
  return s.replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 120);
}

export function fnv(input: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Short deterministic id from content (not a security digest). */
export function shortId(prefix: string, ...parts: string[]): string {
  const s = parts.join('\u0000');
  return `${prefix}_${fnv(s).toString(36)}${fnv(s, 0x9e3779b9).toString(36)}`;
}
