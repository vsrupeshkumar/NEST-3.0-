/**
 * Context-pack regression gate (benchmarks/context-efficiency.ts).
 *
 * Every labeled scenario is surrounded with ordinary Jira chatter. CI fails if
 * the context pack ever changes a verdict, lets a false verified
 * contradiction through, or stops saving tokens.
 */
import { readFileSync } from 'node:fs';
import { runEfficiency } from '../../benchmarks/context-efficiency';
import type { Dataset } from '../../benchmarks/harness';

const load = (f: string) =>
  JSON.parse(readFileSync(new URL(`../../benchmarks/${f}`, import.meta.url), 'utf8')) as Dataset;

describe.each(['dataset.json', 'unseen-probe.json'])('context pack on %s', (file) => {
  const r = runEfficiency(load(file));
  it('preserves every verdict', () => expect(r.verdictPreserved).toBe(r.scenarios));
  it('is not swayed by chatter', () => expect(r.noiseChangedVerdict).toBe(0));
  it('never verifies a false contradiction', () => expect(r.pack.fp).toBe(0));
  it('sends at least 60% fewer tokens', () => expect(r.reduction).toBeGreaterThan(0.6));
});
