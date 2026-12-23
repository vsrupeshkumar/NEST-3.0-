/**
 * Host bridge stub.
 *
 * The app no longer runs inside a host product, so there is no bridge: every
 * call rejects and `forgeBridgeAvailable()` is always false, which keeps the
 * frontend on its in-browser sandbox. The exports are unchanged so callers
 * compile until they stop using them.
 */
type InvokePayload = Record<string, unknown> | undefined;

/** Is a host bridge present? Never, in the standalone app. */
export function forgeBridgeAvailable(): boolean {
  return false;
}

const unavailable = () => new Error('Host bridge unavailable: ContextCourt runs standalone');

export async function invoke<T = unknown>(_functionKey: string, _payload?: InvokePayload): Promise<T> {
  throw unavailable();
}

export const view = {
  async getContext(): Promise<unknown> {
    throw unavailable();
  },
};
