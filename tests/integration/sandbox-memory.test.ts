/**
 * The sandbox runs the production MemoryService: a fix approved and verified
 * on PAY-142 is recalled on PAY-143 (same drift, another team), the trace
 * shows every step with its actor kind, replay reproduces the verdict, and a
 * simulated Jira comment marks drift.
 */
import { describe, expect, it } from 'vitest';
import {
  decideSandboxProposal,
  executeSandboxProposal,
  listSandboxCases,
  listSandboxProposals,
  prepareSandboxProposal,
  runSandboxAnalysis,
  sandboxDecisionTrace,
  sandboxMemoryOverview,
  sandboxReplayTrace,
  sandboxSearchMemory,
  sandboxSimulateComment,
} from '../../src/frontend/sandbox/sandboxEngine';

describe('sandbox collective memory', () => {
  it('learns on PAY-142 and recalls on PAY-143', async () => {
    const first = await runSandboxAnalysis('PAY-142');
    expect(first.memory.context.verdictPreserved).toBe(true);
    expect(first.memory.context.reduction).toBeGreaterThan(0.5);
    expect(first.memory.context.rejectedCount).toBeGreaterThanOrEqual(3);

    const before = await runSandboxAnalysis('PAY-143');
    expect(before.memory.recalls).toEqual([]);

    const c = listSandboxCases().find((x) => x.caseId === 'case-pay-142')!;
    const prepared = await prepareSandboxProposal(c.caseId, c.findingIds[0]!);
    expect(prepared.status).toBe('OK');
    const id = (prepared as { proposalId: string }).proposalId;
    expect((await decideSandboxProposal(id, 'approve')).status).toBe('OK');
    await executeSandboxProposal(id);
    expect(listSandboxProposals().find((p) => p.id === id)!.verification?.outcome).toBe('VERIFIED');

    const after = await runSandboxAnalysis('PAY-143');
    expect(after.memory.recalls[0]).toMatchObject({
      issueKey: 'PAY-142',
      outcome: 'fixed_verified',
      scope: 'shared',
    });

    const search = await sandboxSearchMemory('high-value transfer approval');
    expect(search.hits[0]!.precedent.issueKey).toBe('PAY-142');
    const overview = await sandboxMemoryOverview();
    expect(overview.shared).toBeGreaterThanOrEqual(1);
    expect(overview.stats.analysesWithRecall).toBeGreaterThanOrEqual(1);

    const t = (await sandboxDecisionTrace('PAY-142'))!;
    const kinds = t.trace.steps.map((s) => s.kind);
    expect(kinds).toEqual(
      expect.arrayContaining([
        'select',
        'verify',
        'verdict',
        'propose',
        'decide',
        'execute',
        'readback',
        'learn',
      ]),
    );
    expect(t.trace.steps.find((s) => s.kind === 'propose')!.actorKind).toBe('agent');
    expect(t.trace.steps.find((s) => s.kind === 'decide')!.actorKind).toBe('human');

    expect(await sandboxReplayTrace('PAY-142')).toMatchObject({ reproduced: true, snapshotIntact: true });

    await sandboxSimulateComment('PAY-142');
    expect((await sandboxDecisionTrace('PAY-142'))!.drift?.event).toBe('commented');
  });
});
