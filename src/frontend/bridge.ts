/**
 * Lazy Forge bridge.
 *
 * `@forge/bridge` 5.x calls `getCallBridge()` while its modules are being
 * IMPORTED, and that throws when the page is not hosted inside an Atlassian
 * product. A static `import { invoke } from '@forge/bridge'` therefore crashes
 * the standalone browser preview before React mounts (a blank page).
 *
 * Every frontend bridge call goes through this module instead: the real
 * bridge is loaded with a dynamic import only when it is actually present, so
 * the preview runs the in-browser sandbox and the Forge panel is unchanged.
 */
type ForgeBridge = typeof import('@forge/bridge');
type InvokePayload = Parameters<ForgeBridge['invoke']>[1];

/** Is the Forge Custom UI bridge present? Mirrors @forge/bridge's own check. */
export function forgeBridgeAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as { __bridge?: { callBridge?: unknown } }).__bridge?.callBridge);
}

let loading: Promise<ForgeBridge> | null = null;

function loadBridge(): Promise<ForgeBridge> {
  if (!forgeBridgeAvailable()) {
    return Promise.reject(new Error('Forge bridge unavailable: running outside an Atlassian product'));
  }
  loading ??= import('@forge/bridge');
  return loading;
}

export async function invoke<T = unknown>(functionKey: string, payload?: InvokePayload): Promise<T> {
  const bridge = await loadBridge();
  return bridge.invoke<T>(functionKey, payload);
}

export const view = {
  async getContext(): Promise<unknown> {
    const bridge = await loadBridge();
    return bridge.view.getContext();
  },
};
