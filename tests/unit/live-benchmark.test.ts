import { runLiveBenchmark } from '../../src/frontend/sandbox/liveBenchmark';

describe('landing-page benchmark is computed, not typed in', () => {
  it('runs the real harness over the committed dataset and probe', async () => {
    const b = await runLiveBenchmark();
    expect(b.overall.n).toBe(260);
    expect(b.overall.fp).toBe(0);
    expect(b.probe.n).toBe(24);
    expect(b.probe.fp).toBe(0);
    expect(b.overall.f1).toBeGreaterThan(0.9);
  });
});
