/**
 * The README is what judges read first, so its numbers must agree with each
 * other and with the repository. This fails when a count goes stale
 * (it caught "361 / 361", "404 / 404" and "2 Playwright tests" left behind).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STEPS } from '../../src/frontend/sandbox/selfCheck';

const ROOT = join(__dirname, '..', '..');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { engines: { node: string } };
const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as {
  packages: Record<string, { engines?: { node?: string } }>;
};

const all = (re: RegExp) => [...README.matchAll(re)].map((m) => m[1]!);

describe('README facts', () => {
  it('states one unit-test total everywhere', () => {
    const totals = [...all(/(\d+) \/ \1 tests/g), ...all(/\*\*(\d+) \/ \1\*\* \(\d+ files\)/g)];
    expect(totals.length).toBeGreaterThan(0);
    expect(new Set(totals)).toEqual(new Set([totals[0]]));
    // Every "N / M tests" is a full pass (no stale partial totals).
    for (const m of README.matchAll(/(\d+) \/ (\d+) tests/g)) expect(m[1]).toBe(m[2]);
  });

  it('counts the Playwright tests that exist', () => {
    const e2e = join(ROOT, 'e2e');
    const count = readdirSync(e2e)
      .filter((f) => f.endsWith('.spec.ts'))
      .reduce((n, f) => n + (readFileSync(join(e2e, f), 'utf8').match(/^\s*test\(/gm) ?? []).length, 0);
    const claimed = all(/(\d+) Playwright tests/g);
    expect(claimed.length).toBeGreaterThan(0);
    for (const c of claimed) expect(Number(c)).toBe(count);
  });

  it('asks for the Node version the package declares', () => {
    expect(lock.packages['']?.engines?.node).toBe(pkg.engines.node);
    const min = pkg.engines.node.replace(/^>=/, '');
    expect(README).toContain(`Node ${min} or newer`);
  });

  it('names the self-check by its real number of claims', () => {
    for (const n of all(/(\d+) claims/g)) expect(Number(n)).toBe(STEPS.length);
  });
});
