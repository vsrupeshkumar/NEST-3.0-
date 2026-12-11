/**
 * Every `handler:` in manifest.yml must name a function its module exports.
 * Forge resolves handlers by name at runtime, and a missing export breaks
 * that function on every call; neither `forge lint` nor the type checker sees
 * it. A merge once dropped all fourteen Rovo handler exports from
 * src/rovo/index.ts while the manifest still named them.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const manifest = readFileSync(join(ROOT, 'manifest.yml'), 'utf8');
const handlers = [...manifest.matchAll(/^\s*handler:\s*([\w/.-]+)\.(\w+)\s*$/gm)].map((m) => ({
  module: m[1]!,
  name: m[2]!,
}));

describe('manifest handlers', () => {
  it('the manifest names handlers in each module this app ships', () => {
    expect(new Set(handlers.map((h) => h.module))).toEqual(
      new Set(['resolvers/index', 'rovo/index', 'events/index']),
    );
  });

  it.each(handlers.map((h) => [`${h.module}.${h.name}`, h] as const))(
    '%s is an exported function',
    async (_label, h) => {
      const mod = (await import(join(ROOT, 'src', `${h.module}.ts`))) as Record<string, unknown>;
      expect(typeof mod[h.name]).toBe('function');
    },
  );
});
