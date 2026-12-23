/// <reference types="vite/client" />
/**
 * The frontend runs the court engine locally, in the browser tab. It has no
 * host platform bridge and no remote resolver: no frontend module may import
 * a platform SDK (`@forge/*`, `@atlaskit/*`) or the removed bridge module.
 */
const sources = import.meta.glob('../../src/frontend/**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

describe('frontend: local engine only', () => {
  it('no frontend module imports a platform SDK', () => {
    const offenders = Object.entries(sources)
      .filter(
        ([, src]) =>
          /from\s+['"]@(forge|atlaskit)\//.test(src) || /import\(['"]@(forge|atlaskit)\//.test(src),
      )
      .map(([path]) => path);
    expect(Object.keys(sources).length).toBeGreaterThan(5);
    expect(offenders).toEqual([]);
  });

  it('no frontend module imports the removed bridge', () => {
    const offenders = Object.entries(sources)
      .filter(([, src]) => /from\s+['"](\.\.?\/)+bridge['"]/.test(src))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
    expect(Object.keys(sources).some((p) => p.endsWith('/frontend/bridge.ts'))).toBe(false);
  });
});
