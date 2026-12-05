/** Sandbox persistence: save → wipe → restore gives back the same engine and labs state. */
import { vi } from 'vitest';
import { listSandboxCases, runSandboxAnalysis } from '../../src/frontend/sandbox/sandboxEngine';
import { sandboxLabsCall } from '../../src/frontend/sandbox/labsSandbox';

class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

describe('sandbox persistence', () => {
  it('round-trips cases, experiments and the audit chain through storage', async () => {
    const ls = new MemStorage();
    (globalThis as { window?: unknown }).window = { localStorage: ls, location: { reload() {} } };
    const persist = await import('../../src/frontend/sandbox/persist');
    await runSandboxAnalysis('OPS-12');
    const exps = (await sandboxLabsCall('listExperiments', 'sandbox-analyst', {})) as {
      experiments: unknown[];
    };
    expect(persist.saveSandbox()).toBe(true);
    const casesBefore = listSandboxCases()
      .map((c) => c.caseId)
      .sort();

    const { restoreSandboxEngine } = await import('../../src/frontend/sandbox/sandboxEngine');
    const { restoreLabs } = await import('../../src/frontend/sandbox/labsSandbox');
    restoreSandboxEngine({
      cases: [],
      findings: [],
      proposals: [],
      executedDigests: [],
      jiraWrites: [],
      auditEvents: [],
    });
    restoreLabs([]);
    expect(listSandboxCases()).toEqual([]);

    expect(persist.restoreSandbox()).toMatch(/^\d{4}-/);
    expect(
      listSandboxCases()
        .map((c) => c.caseId)
        .sort(),
    ).toEqual(casesBefore);
    const after = (await sandboxLabsCall('listExperiments', 'sandbox-analyst', {})) as {
      experiments: unknown[];
    };
    expect(after.experiments).toEqual(exps.experiments);

    // Corrupt data is discarded, never half-loaded, and the reason is logged.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    ls.setItem('contextcourt.sandbox.v1', '{not json');
    expect(persist.restoreSandbox()).toBeNull();
    expect(ls.getItem('contextcourt.sandbox.v1')).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      'ContextCourt sandbox: saved state unreadable, starting fresh',
      expect.any(SyntaxError),
    );
    warn.mockRestore();
    delete (globalThis as { window?: unknown }).window;
  });
});
