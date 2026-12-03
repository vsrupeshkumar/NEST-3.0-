/**
 * In-memory store with the same surface and semantics as `@forge/kvs`:
 * values are cloned on write and read (no shared references), prefix queries
 * are paged with real cursors, and the query builder is not awaitable.
 * Used for the isolated evaluation store and the browser sandbox.
 */
export class InMemoryOsKvs {
  private data = new Map<string, string>();
  constructor(private readonly onChange?: (key: string) => void) {}

  async set(key: string, value: unknown, options?: { keyPolicy?: string }): Promise<unknown> {
    // Same contract as @forge/kvs: create-if-absent fails when the key exists.
    if (options?.keyPolicy === 'FAIL_IF_EXISTS' && this.data.has(key)) throw new Error('KEY_ALREADY_EXISTS');
    this.data.set(key, JSON.stringify(value));
    this.onChange?.(key);
    return value;
  }
  async get(key: string): Promise<unknown> {
    const v = this.data.get(key);
    return v === undefined ? undefined : JSON.parse(v);
  }
  async delete(key: string): Promise<unknown> {
    const had = this.data.delete(key);
    this.onChange?.(key);
    return had;
  }
  /** Raw entries, for persistence. */
  dump(): Array<[string, string]> {
    return [...this.data.entries()];
  }
  load(entries: Array<[string, string]>): void {
    this.data = new Map(entries);
  }
  query() {
    const state: { prefix?: string; equal?: string; cursor?: string; limit: number } = { limit: 20 };
    const builder = {
      where: (_p: 'key', c: { beginsWith?: string; equalTo?: string }) => {
        state.prefix = c.beginsWith;
        state.equal = c.equalTo;
        return builder;
      },
      cursor: (c?: string) => {
        state.cursor = c;
        return builder;
      },
      limit: (n: number) => {
        state.limit = Math.max(1, Math.min(100, n));
        return builder;
      },
      getMany: async <T = unknown>() => {
        const keys = [...this.data.keys()]
          .filter((k) =>
            state.equal !== undefined ? k === state.equal : !state.prefix || k.startsWith(state.prefix),
          )
          .sort();
        const start = state.cursor ? keys.findIndex((k) => k > state.cursor!) : 0;
        const page = start < 0 ? [] : keys.slice(start, start + state.limit);
        const last = page.at(-1);
        const more = start >= 0 && start + state.limit < keys.length;
        return {
          results: page.map((key) => ({ key, value: JSON.parse(this.data.get(key)!) as T })),
          ...(more && last ? { nextCursor: last } : {}),
        };
      },
    };
    return builder;
  }
}
