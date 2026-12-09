/**
 * Resolution regression gate (benchmarks/resolution-bench.ts).
 *
 * Invariants, not tuned numbers: ContextCourt never reports a conflict as
 * resolved when it is not, misses no real resolution, never writes on an
 * approval whose evidence changed, and names each hard case's verdict. The
 * baselines are reported (npm run bench:resolution); the gate only checks
 * that the scenarios still tell the methods apart.
 */
import { runResolutionBench } from '../../benchmarks/resolution-bench';

describe('resolution benchmark', async () => {
  const report = await runResolutionBench();
  const score = (m: string) => report.scores.find((s) => s.method === m)!;
  const verdict = (id: string) => report.results.find((r) => r.id === id)!.verdict;

  it('ContextCourt never claims a false resolution and misses none', () => {
    const cc = score('contextcourt');
    expect(cc.falseResolved).toBe(0);
    expect(cc.missedResolved).toBe(0);
    expect(cc.correct).toBe(cc.n);
  });

  it('never writes on evidence that changed after approval', () => {
    expect(report.staleWrites.n).toBeGreaterThanOrEqual(2);
    expect(report.staleWrites.contextcourt).toBe(0);
    expect(report.staleWrites.unbound).toBe(report.staleWrites.n);
  });

  it('names the hard cases', () => {
    expect(verdict('R1')).toBe('RESOLVED');
    expect(verdict('R2')).toBe('ORDER_PENDING');
    expect(verdict('R3')).toBe('RESOLVED');
    for (const id of ['R4', 'R5', 'R8', 'R9']) expect(verdict(id)).toBe('REOPENED');
    expect(verdict('R6')).toBe('CANNOT_CONFIRM');
    expect(verdict('R7')).toBe('RESOLVED');
  });

  it('still separates the methods (each baseline is wrong somewhere)', () => {
    for (const m of ['action_success', 'write_readback', 'naive_rerun'])
      expect(score(m).correct).toBeLessThan(score(m).n);
  });
});
