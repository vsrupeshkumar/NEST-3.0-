/// <reference types="vite/client" />
/**
 * Standalone preview guard.
 *
 * `@forge/bridge` 5.x throws while its modules are being imported when the
 * page is not hosted in an Atlassian product. One static import anywhere in
 * the frontend therefore blanks the zero-credential browser preview — which
 * is exactly what shipped before this guard existed. All bridge access must
 * go through src/frontend/bridge.ts, which loads the bridge lazily.
 */
import { forgeBridgeAvailable, invoke, view } from '../../src/frontend/bridge';

const sources = import.meta.glob('../../src/frontend/**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

describe('standalone preview: lazy Forge bridge', () => {
  it('no frontend module statically imports @forge/bridge (except the lazy wrapper)', () => {
    const offenders = Object.entries(sources)
      .filter(([path]) => !path.endsWith('/frontend/bridge.ts'))
      .filter(([, src]) => /from\s+['"]@forge\/bridge['"]/.test(src))
      .map(([path]) => path);
    expect(Object.keys(sources).length).toBeGreaterThan(5);
    expect(offenders).toEqual([]);
  });

  it('outside Atlassian the bridge is reported unavailable and calls reject instead of throwing', async () => {
    expect(forgeBridgeAvailable()).toBe(false);
    await expect(invoke('health')).rejects.toThrow(/outside an Atlassian product/);
    await expect(view.getContext()).rejects.toThrow(/outside an Atlassian product/);
  });
});
