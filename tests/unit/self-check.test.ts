/**
 * The self-check runs the real sandbox engine end to end. It must pass on
 * the real engine, wait for a person before anything runs, and keep a
 * rejected fix from ever running.
 */
import { describe, expect, it } from 'vitest';
import { SelfCheck, STEPS, selfCheckReport, tally } from '../../src/frontend/sandbox/selfCheck';
import {
  listSandboxProposals,
  probeExecution,
  probeSelfApproval,
} from '../../src/frontend/sandbox/sandboxEngine';

describe('self-check', () => {
  it('stops for the human, then every claim holds when they approve', async () => {
    const seen: string[] = [];
    const sc = new SelfCheck((s) => seen.push(s.results.you!.state));
    await sc.runToDecision();
    const before = sc.snapshot();
    expect(before.results.you!.state).toBe('waiting');
    expect(before.pending?.proposalId).toBeTruthy();
    // Nothing ran on its own: the drafted fix is still pending.
    const p = listSandboxProposals().find((x) => x.id === before.pending!.proposalId)!;
    expect(p.state).toBe('PENDING_APPROVAL');
    for (const id of ['bench', 'silence', 'cite', 'draft', 'self', 'nowrite'])
      expect(before.results[id]!.state, `${id}: ${before.results[id]!.detail}`).toBe('pass');

    await sc.decide('approve');
    const after = sc.snapshot();
    expect(after.done).toBe(true);
    expect(tally(after)).toMatchObject({ pass: STEPS.length, fail: 0, skipped: 0, total: STEPS.length });
    expect(listSandboxProposals().find((x) => x.id === before.pending!.proposalId)!.state).toBe('EXECUTED');
    expect(seen).toContain('waiting');

    const report = selfCheckReport(after, 'v-test');
    expect(report.steps).toHaveLength(STEPS.length);
    expect(report.decision).toBe('approve');
  }, 60_000);

  it('a rejected fix never runs', async () => {
    const sc = new SelfCheck();
    await sc.runToDecision();
    const id = sc.snapshot().pending!.proposalId;
    await sc.decide('reject');
    const s = sc.snapshot();
    expect(s.results.run!.state).toBe('pass');
    expect(s.results.readback!.state).toBe('skipped');
    expect(s.results.replay!.state).toBe('skipped');
    expect(tally(s).fail).toBe(0);
    expect(listSandboxProposals().find((x) => x.id === id)!.state).toBe('REJECTED');
    // A second decision is ignored.
    await sc.decide('approve');
    expect(listSandboxProposals().find((x) => x.id === id)!.state).toBe('REJECTED');
  }, 60_000);

  it('probes report refusals without changing the proposal', async () => {
    const sc = new SelfCheck();
    await sc.runToDecision();
    const id = sc.snapshot().pending!.proposalId;
    expect(probeSelfApproval(id).refused).toBe(true);
    const r = await probeExecution(id);
    expect(r).toMatchObject({ refused: true, writesAttempted: 0 });
    expect(listSandboxProposals().find((x) => x.id === id)!.state).toBe('PENDING_APPROVAL');
    expect(probeSelfApproval('nope').refused).toBe(true);
  }, 60_000);
});
