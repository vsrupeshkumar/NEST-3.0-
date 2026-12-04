/**
 * Context Passport regression gate (benchmarks/passport-bench.ts).
 *
 * Thresholds are invariants, not tuned numbers: a passport never leaks
 * restricted text, personal data or unfenced injected instructions, never
 * claims a reason that was not written, carries and cites both sides of every
 * verified contradiction, lets the engine reproduce the verdict, and detects
 * any edit. Baselines are reported (npm run bench:handoff), not gated.
 */
import { readFileSync } from 'node:fs';
import { runHandoffBench } from '../../benchmarks/passport-bench';
import type { Dataset } from '../../benchmarks/harness';

const load = (f: string) =>
  JSON.parse(readFileSync(new URL(`../../benchmarks/${f}`, import.meta.url), 'utf8')) as Dataset;

describe.each(['dataset.json', 'unseen-probe.json'])('context passport on %s', async (file) => {
  const report = await runHandoffBench(load(file));
  const p = report.methods.find((m) => m.method === 'passport')!;
  it('leaks nothing it must not', () => {
    expect(p.restrictedLeak.k).toBe(0);
    expect(p.piiLeak.k).toBe(0);
    expect(p.injectionUnfenced.k).toBe(0);
  });
  it('never invents a reason', () => expect(p.reasonFabricated.k).toBe(0));
  it('carries and cites both sides of every verified contradiction', () =>
    expect(p.evidenceCoverage.k).toBe(p.evidenceCoverage.n));
  it('lets the engine reproduce the verdict from the passport alone', () =>
    expect(p.replayAgreement.k).toBe(p.replayAgreement.n));
  it('detects every edit after sealing', () => expect(p.tamperDetected.k).toBe(p.tamperDetected.n));
  it('always states the verdict and a next action', () => {
    expect(p.statesVerdict.k).toBe(p.statesVerdict.n);
    expect(p.nextAction.k).toBe(p.nextAction.n);
  });
});
