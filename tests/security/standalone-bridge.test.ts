/// <reference types="vite/client" />
/**
 * Standalone guard: ContextCourt runs on its own, with no host-product
 * runtime. No frontend module may import a Forge package, statically or
 * lazily, so the app can never depend on running inside a host product.
 */
const sources = import.meta.glob('../../src/frontend/**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

describe('standalone app: no host runtime', () => {
  it('no frontend module imports a Forge package', () => {
    const offenders = Object.entries(sources)
      .filter(([, src]) => /(from\s+|import\(\s*)['"]@forge\//.test(src))
      .map(([path]) => path);
    expect(Object.keys(sources).length).toBeGreaterThan(5);
    expect(offenders).toEqual([]);
  });
});
