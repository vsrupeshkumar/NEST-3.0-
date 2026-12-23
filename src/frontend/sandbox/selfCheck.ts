/**
 * The self-check: the product's main claims, each checked by running the real
 * engine in this browser tab, with the reader as the human who approves.
 *
 * Nothing is scripted to pass. Each step calls the same sandbox engine the
 * dashboard uses (and, through it, src/core) and passes only if the engine's
 * own answer meets the claim. The approval step waits for the reader: the
 * check never approves anything on its own.
 *
 * Floors match the CI gate (tests/unit/benchmark-gate.test.ts).
 */
import { runLiveBenchmark } from './liveBenchmark';
import {
  decideSandboxProposal,
  executeSandboxProposal,
  getSandboxCertificate,
  listSandboxProposals,
  prepareSandboxProposal,
  probeExecution,
  probeSelfApproval,
  probeTamper,
  runSandboxAnalysis,
  verifySandboxChainAsync,
} from './sandboxEngine';

export const RECALL_FLOOR = 0.86;
export const CLEAN_KEY = 'PAY-150';
export const CLASH_KEY = 'PAY-142';

export type StepState = 'idle' | 'running' | 'pass' | 'fail' | 'waiting' | 'skipped';

export interface StepDef {
  id: string;
  title: string;
  /** The claim, in one line. */
  claim: string;
  human?: boolean;
}

export const STEPS: readonly StepDef[] = [
  {
    id: 'bench',
    title: 'Zero false alarms',
    claim: 'The full benchmark runs here. No false verdict.',
  },
  { id: 'silence', title: 'No evidence, no verdict', claim: `A clean issue (${CLEAN_KEY}) gets no verdict.` },
  {
    id: 'cite',
    title: 'Both sides cited',
    claim: `${CLASH_KEY}: the verdict quotes both sides and is sealed.`,
  },
  { id: 'draft', title: 'Agents only draft', claim: 'The fix is drafted. It waits for a person.' },
  { id: 'self', title: 'No self-approval', claim: 'Whoever drafted it cannot approve it.' },
  { id: 'nowrite', title: 'No write before yes', claim: 'Running it before approval is refused.' },
  { id: 'you', title: 'Your call', claim: 'You decide. Approve or reject.', human: true },
  { id: 'run', title: 'Runs what you decided', claim: 'Approved: runs once. Rejected: never runs.' },
  { id: 'readback', title: 'Read back from source', claim: 'The change is read back and confirmed.' },
  { id: 'replay', title: 'One approval, one run', claim: 'Running the same approval twice is refused.' },
  { id: 'chain', title: 'Audit chain intact', claim: 'Every step above is in a hash-chained ledger.' },
  { id: 'tamper', title: 'Tampering caught', claim: 'Change one byte of the ledger: the chain breaks.' },
];

export interface StepResult {
  state: StepState;
  detail: string;
  ms: number;
}

export interface PendingDecision {
  proposalId: string;
  target: string;
  operation: string;
  expectedChange: string;
  payloadDigest: string;
}

export interface SelfCheckSnapshot {
  results: Record<string, StepResult>;
  pending: PendingDecision | null;
  decision: 'approve' | 'reject' | null;
  done: boolean;
  startedAt: string | null;
  finishedAt: string | null;
}

type Outcome = { pass: boolean; detail: string } | { skip: string };

const f3 = (x: number) => x.toFixed(3);

export class SelfCheck {
  private snap: SelfCheckSnapshot = {
    results: Object.fromEntries(STEPS.map((s) => [s.id, { state: 'idle', detail: '', ms: 0 }])),
    pending: null,
    decision: null,
    done: false,
    startedAt: null,
    finishedAt: null,
  };
  private proposalId: string | null = null;

  constructor(private onChange: (s: SelfCheckSnapshot) => void = () => {}) {}

  snapshot(): SelfCheckSnapshot {
    return structuredClone(this.snap);
  }

  private set(id: string, r: Partial<StepResult>) {
    this.snap.results[id] = { ...this.snap.results[id]!, ...r };
    this.onChange(this.snapshot());
  }

  private async step(id: string, fn: () => Promise<Outcome>): Promise<boolean> {
    this.set(id, { state: 'running', detail: '' });
    const t0 = performance.now();
    let out: Outcome;
    try {
      out = await fn();
    } catch (err) {
      out = { pass: false, detail: err instanceof Error ? err.message : String(err) };
    }
    const ms = Math.round(performance.now() - t0);
    if ('skip' in out) {
      this.set(id, { state: 'skipped', detail: out.skip, ms });
      return true;
    }
    this.set(id, { state: out.pass ? 'pass' : 'fail', detail: out.detail, ms });
    return out.pass;
  }

  /** Run every step up to the reader's decision. */
  async runToDecision(): Promise<void> {
    this.snap.startedAt = new Date().toISOString();
    await this.step('bench', async () => {
      const b = await runLiveBenchmark();
      const o = b.overall;
      return {
        pass: o.fp === 0 && o.recall >= RECALL_FLOOR,
        detail: `${o.n} scenarios · ${o.fp} false alarms · precision ${f3(o.precision)} · recall ${f3(o.recall)} (floor ${RECALL_FLOOR}) · ran in ${b.ms} ms`,
      };
    });
    await this.step('silence', async () => {
      const r = await runSandboxAnalysis(CLEAN_KEY);
      const verified = r.findings.filter((f) => f.status === 'VERIFIED_CONTRADICTION').length;
      return { pass: verified === 0, detail: `status ${r.status} · ${verified} verified findings` };
    });
    let caseId: string | null = null;
    let findingId: string | null = null;
    const cited = await this.step('cite', async () => {
      const r = await runSandboxAnalysis(CLASH_KEY);
      const f = r.findings.find((x) => x.status === 'VERIFIED_CONTRADICTION');
      if (!f || !r.caseId) return { pass: false, detail: `status ${r.status} · no verified finding` };
      caseId = r.caseId;
      findingId = f.findingId;
      const sides = new Set(f.competingClaims.map((c) => c.evidenceId)).size;
      const sealed = getSandboxCertificate(f.findingId) !== null;
      return {
        pass: sides >= 2 && f.supportingEvidenceIds.length > 0 && sealed,
        detail: `${f.competingClaims.length} quotes from ${sides} sources · certificate ${sealed ? 'sealed' : 'missing'}`,
      };
    });
    if (!cited || !caseId || !findingId) return this.abort('needs a verified finding');

    const drafted = await this.step('draft', async () => {
      const res = await prepareSandboxProposal(caseId!, findingId!);
      if (res.status !== 'OK') return { pass: false, detail: res.status };
      this.proposalId = res.proposalId;
      const p = listSandboxProposals().find((x) => x.id === res.proposalId)!;
      return {
        pass: p.state === 'PENDING_APPROVAL',
        detail: `${p.id} · ${p.operation} on ${p.target} · ${p.state}`,
      };
    });
    if (!drafted || !this.proposalId) return this.abort('needs a drafted fix');
    const id = this.proposalId;

    await this.step('self', async () => {
      const r = probeSelfApproval(id);
      return { pass: r.refused, detail: r.refused ? `refused: ${r.reason}` : r.reason };
    });
    await this.step('nowrite', async () => {
      const r = await probeExecution(id);
      return {
        pass: r.refused && r.writesAttempted === 0,
        detail: `${r.refused ? 'refused' : 'ran'} · ${r.writesAttempted} writes · ${r.reason}`,
      };
    });

    const p = listSandboxProposals().find((x) => x.id === id)!;
    this.snap.pending = {
      proposalId: id,
      target: p.target,
      operation: p.operation,
      expectedChange: p.expectedChange,
      payloadDigest: p.payloadDigest,
    };
    this.set('you', { state: 'waiting', detail: 'Waiting for you' });
  }

  /** The reader's decision, then the rest of the steps. */
  async decide(decision: 'approve' | 'reject'): Promise<void> {
    const id = this.proposalId;
    if (!id || this.snap.decision) return;
    this.snap.decision = decision;
    this.snap.pending = null;
    await this.step('you', async () => {
      const r = await decideSandboxProposal(
        id,
        decision,
        decision === 'reject' ? 'Rejected in the self-check' : null,
      );
      return {
        pass: r.status === 'OK',
        detail: `${decision === 'approve' ? 'Approved' : 'Rejected'} by you (reviewer seat)`,
      };
    });

    if (decision === 'approve') {
      let verification: string | null = null;
      await this.step('run', async () => {
        const r = await executeSandboxProposal(id);
        const final = listSandboxProposals().find((x) => x.id === id);
        verification = final?.verification?.outcome ?? null;
        return {
          pass: r.outcome?.state === 'EXECUTED',
          detail: `${r.outcome?.state ?? r.status} · ${r.outcome?.detail ?? ''}`,
        };
      });
      await this.step('readback', async () => ({
        pass: verification === 'VERIFIED',
        detail: `read-back ${verification ?? 'not run'}`,
      }));
      await this.step('replay', async () => {
        const r = await probeExecution(id);
        return {
          pass: r.refused && r.writesAttempted === 0,
          detail: `second run ${r.refused ? 'refused' : 'ran'} · ${r.reason}`,
        };
      });
    } else {
      await this.step('run', async () => {
        const r = await probeExecution(id);
        return {
          pass: r.refused && r.writesAttempted === 0,
          detail: `${r.refused ? 'refused' : 'ran'} · ${r.writesAttempted} writes · ${r.reason}`,
        };
      });
      await this.step('readback', async () => ({ skip: 'Rejected: nothing ran, nothing to read back' }));
      await this.step('replay', async () => ({ skip: 'Rejected: no approval to replay' }));
    }
    await this.finishLedger();
  }

  private async finishLedger() {
    await this.step('chain', async () => {
      const r = await verifySandboxChainAsync();
      return { pass: r.valid, detail: `${r.eventCount} events · chain ${r.valid ? 'intact' : 'BROKEN'}` };
    });
    await this.step('tamper', async () => {
      const r = await probeTamper();
      return {
        pass: r.caught,
        detail: `1 byte changed in a copy of ${r.eventCount} events · ${r.caught ? 'caught' : 'missed'}`,
      };
    });
    this.snap.done = true;
    this.snap.finishedAt = new Date().toISOString();
    this.onChange(this.snapshot());
  }

  private abort(why: string) {
    for (const s of STEPS)
      if (this.snap.results[s.id]!.state === 'idle')
        this.snap.results[s.id] = { state: 'skipped', detail: why, ms: 0 };
    this.snap.done = true;
    this.snap.finishedAt = new Date().toISOString();
    this.onChange(this.snapshot());
  }
}

/** Counts for the score ring. */
export function tally(s: SelfCheckSnapshot) {
  const rs = Object.values(s.results);
  return {
    pass: rs.filter((r) => r.state === 'pass').length,
    fail: rs.filter((r) => r.state === 'fail').length,
    skipped: rs.filter((r) => r.state === 'skipped').length,
    total: rs.length,
    /** Engine time: the steps themselves, not the wait for the reader. */
    ms: rs.reduce((a, r) => a + r.ms, 0),
  };
}

/** A plain report of one run, for download. Holds no personal data. */
export function selfCheckReport(s: SelfCheckSnapshot, version: string) {
  return {
    kind: 'contextcourt.self-check',
    version,
    mode: 'local engine (real engine in the browser, Meko runs recorded)',
    startedAt: s.startedAt,
    finishedAt: s.finishedAt,
    decision: s.decision,
    totals: tally(s),
    steps: STEPS.map((d) => ({ id: d.id, title: d.title, claim: d.claim, ...s.results[d.id]! })),
  };
}
