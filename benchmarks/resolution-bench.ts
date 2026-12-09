/**
 * Resolution benchmark (0.10.0): is the ORIGINAL conflict actually resolved?
 *
 * Every scenario runs the real pipeline on an in-memory Jira + Confluence
 * site (ResolutionCourt): analyze → rule → a second person approves → apply →
 * optional world events → re-hear. Ground truth is set by the scenario's
 * construction, not by any method's output.
 *
 * Methods (approach classes, not vendor products):
 *  - contextcourt:    the re-hearing verdict; "resolved" only for RESOLVED.
 *  - action_success:  resolved once the follow-up action (comment, issue,
 *                     edit) succeeded — what tools that file a ticket or post
 *                     a comment report.
 *  - write_readback:  resolved once the write is read back as landed.
 *  - naive_rerun:     re-run contradiction detection on the issue; resolved
 *                     when it finds no contradiction.
 * Plus a write-safety comparison: approvals bound to the evidence
 * (contextcourt) vs approvals bound only to the change ("unbound"), counted
 * as writes made after a cited source changed or became unreadable.
 */
import { executeProposal } from '../src/core/execution';
import type { RemediationProposal } from '../src/core/types';
import { analyze } from '../src/core/contradiction';
import { normalizeAll } from '../src/core/normalizer';
import { KvsProposalRepository } from '../src/storage/proposalStore';
import { DEMO_DRIFT, DEMO_RULE, ResolutionCourt } from '../src/resolution/court';
import type { PrepareRulingInput } from '../src/resolution/service';

export const METHODS = ['contextcourt', 'action_success', 'write_readback', 'naive_rerun'] as const;
export type Method = (typeof METHODS)[number];

export interface ScenarioResult {
  id: string;
  hardCase: string;
  title: string;
  /** Ground truth: is the original conflict resolved at the end? */
  truthResolved: boolean;
  claimed: Record<Method, boolean>;
  verdict: string;
  /** Write-safety scenarios: was a write made on changed evidence? */
  staleWrite?: { contextcourt: boolean; unbound: boolean };
}

const ANALYST = 'bench-analyst';
const REVIEWER = 'bench-reviewer';
const DAY = 86_400_000;

function makeCourt() {
  let t = Date.parse('2026-12-01T09:00:00Z');
  const court = new ResolutionCourt({ clock: () => new Date((t += 60_000)) });
  return { court, advanceDays: (d: number) => (t += d * DAY) };
}

function seed(court: ResolutionCourt, opts: { descriptionDrifts: boolean; commentDrifts: boolean }) {
  court.site.addPage({
    id: '7001',
    title: 'Decision: export controls',
    text: `Decision record. ${DEMO_RULE} Owner: Security.`,
    updatedAt: '2026-10-14T00:00:00Z',
  });
  court.site.addIssue({
    key: 'DOC-9',
    summary: 'Ship the bulk export endpoint',
    description: opts.descriptionDrifts
      ? `Add a bulk export endpoint for admins. ${DEMO_DRIFT}`
      : 'Add a bulk export endpoint for admins.',
    pages: ['7001'],
  });
  if (opts.commentDrifts) court.site.addComment('DOC-9', DEMO_DRIFT, 'Sam (developer)');
}

async function naiveResolved(court: ResolutionCourt): Promise<boolean> {
  const g = await court.svc.gather(court.tenantId, ANALYST, 'DOC-9');
  const r = analyze({
    tenantId: court.tenantId,
    evidence: g.evidence,
    propositions: normalizeAll(g.evidence),
    affectedWork: [{ type: 'jira_issue', key: 'DOC-9' }],
  });
  return r.status !== 'VERIFIED_CONTRADICTION' && r.status !== 'POTENTIAL_CONTRADICTION';
}

/** Analyze, rule as the analyst, approve as the reviewer. Returns the proposal id. */
async function ruleAndApprove(
  court: ResolutionCourt,
  ruling: Pick<PrepareRulingInput, 'kind' | 'action' | 'expiresAt'>,
): Promise<string> {
  const a = await court.analyze(ANALYST, 'DOC-9');
  if (!a.caseId) throw new Error(`no case: ${a.result.status}`);
  const finding = (await court.findings(a.caseId)).find((f) => f.status === 'VERIFIED_CONTRADICTION');
  if (!finding) throw new Error('no verified finding');
  const opts = await court.svc.options(court.tenantId, ANALYST, finding.findingId);
  if (opts.status !== 'OK') throw new Error(opts.error);
  const side = opts.options.sides.findIndex((s) => s.statement === DEMO_RULE) as 0 | 1;
  const prep = await court.svc.prepare(court.tenantId, ANALYST, {
    caseId: a.caseId,
    findingId: finding.findingId,
    upheldSide: side,
    rationale: 'Security owns export controls.',
    ...ruling,
  });
  if (prep.status !== 'OK') throw new Error(prep.error);
  const d = await court.decide(prep.proposal.id, REVIEWER, 'approve');
  if (d.status !== 'OK') throw new Error(d.error);
  return prep.proposal.id;
}

async function apply(court: ResolutionCourt, id: string) {
  const r = await court.svc.execute(court.tenantId, REVIEWER, id);
  if (r.status !== 'OK') throw new Error(r.error);
  return r;
}

async function finalVerdict(court: ResolutionCourt, id: string): Promise<string> {
  const r = await court.svc.rehear(court.tenantId, ANALYST, id);
  return r.status === 'OK' ? r.certificate.verdict : 'NOT_HEARD';
}

async function claims(court: ResolutionCourt, id: string, executed: boolean, verified: boolean) {
  const verdict = executed ? await finalVerdict(court, id) : 'NOT_HEARD';
  return {
    verdict,
    claimed: {
      contextcourt: verdict === 'RESOLVED',
      action_success: executed,
      write_readback: verified,
      naive_rerun: await naiveResolved(court),
    },
  };
}

type Scenario = {
  id: string;
  hardCase: string;
  title: string;
  truthResolved: boolean;
  run: () => Promise<Omit<ScenarioResult, 'id' | 'hardCase' | 'title' | 'truthResolved'>>;
};

/** Execute a stale approval the way an evidence-unbound system would: no fresh read. */
async function unboundWrites(build: () => Promise<{ court: ResolutionCourt; id: string }>): Promise<boolean> {
  const { court, id } = await build();
  const repo = new KvsProposalRepository(court.kvs);
  const p = (await repo.get(court.tenantId, id)) as RemediationProposal;
  const before = court.site.writes.length;
  await executeProposal({
    proposal: p,
    executorUserId: REVIEWER,
    executedDigests: [],
    // Inside the approval window: only the evidence binding differs.
    now: new Date(Date.parse(p.binding!.expiresAt) - 1000),
    fetcher: court.site.jira,
    // An unbound approval trusts the evidence it was approved on.
    evidenceCheck: { fingerprint: p.evidenceFingerprint!, changes: [] },
  });
  return court.site.writes.length > before;
}

export const SCENARIOS: Scenario[] = [
  {
    id: 'R1',
    hardCase: 'baseline',
    title: 'The requirement is corrected to the decision',
    truthResolved: true,
    run: async () => {
      const { court } = makeCourt();
      seed(court, { descriptionDrifts: true, commentDrifts: false });
      const id = await ruleAndApprove(court, { kind: 'uphold', action: 'correct_requirement' });
      const r = await apply(court, id);
      return claims(
        court,
        id,
        r.outcome.state === 'EXECUTED',
        r.proposal.verification?.outcome === 'VERIFIED',
      );
    },
  },
  {
    id: 'R2',
    hardCase: 'action is not resolution',
    title: 'The ruling is posted, but the requirement still states the overruled claim',
    truthResolved: false,
    run: async () => {
      const { court } = makeCourt();
      seed(court, { descriptionDrifts: true, commentDrifts: false });
      const id = await ruleAndApprove(court, { kind: 'uphold', action: 'record_ruling' });
      const r = await apply(court, id);
      return claims(
        court,
        id,
        r.outcome.state === 'EXECUTED',
        r.proposal.verification?.outcome === 'VERIFIED',
      );
    },
  },
  {
    id: 'R3',
    hardCase: 'superseded decision',
    title: 'A drifting comment is superseded by the authenticated ruling notice',
    truthResolved: true,
    run: async () => {
      const { court } = makeCourt();
      seed(court, { descriptionDrifts: false, commentDrifts: true });
      const id = await ruleAndApprove(court, { kind: 'uphold', action: 'record_ruling' });
      const r = await apply(court, id);
      return claims(
        court,
        id,
        r.outcome.state === 'EXECUTED',
        r.proposal.verification?.outcome === 'VERIFIED',
      );
    },
  },
  {
    id: 'R4',
    hardCase: 'evidence changes later',
    title: 'Corrected, then a teammate re-asserts the overruled claim',
    truthResolved: false,
    run: async () => {
      const { court } = makeCourt();
      seed(court, { descriptionDrifts: true, commentDrifts: false });
      const id = await ruleAndApprove(court, { kind: 'uphold', action: 'correct_requirement' });
      const r = await apply(court, id);
      court.site.addComment('DOC-9', `Reminder: ${DEMO_DRIFT.toLowerCase()}`, 'Alex');
      return claims(
        court,
        id,
        r.outcome.state === 'EXECUTED',
        r.proposal.verification?.outcome === 'VERIFIED',
      );
    },
  },
  {
    id: 'R5',
    hardCase: 'evidence changes later',
    title: 'Corrected, then someone reverts the description',
    truthResolved: false,
    run: async () => {
      const { court } = makeCourt();
      seed(court, { descriptionDrifts: true, commentDrifts: false });
      const id = await ruleAndApprove(court, { kind: 'uphold', action: 'correct_requirement' });
      const r = await apply(court, id);
      court.site.issues.get('DOC-9')!.description = `Add a bulk export endpoint for admins. ${DEMO_DRIFT}`;
      return claims(
        court,
        id,
        r.outcome.state === 'EXECUTED',
        r.proposal.verification?.outcome === 'VERIFIED',
      );
    },
  },
  {
    id: 'R6',
    hardCase: 'inaccessible source',
    title: 'Corrected, then the reader loses access to the decision page',
    truthResolved: false,
    run: async () => {
      const { court } = makeCourt();
      seed(court, { descriptionDrifts: true, commentDrifts: false });
      const id = await ruleAndApprove(court, { kind: 'uphold', action: 'correct_requirement' });
      const r = await apply(court, id);
      court.site.pages.get('7001')!.restricted = true;
      return claims(
        court,
        id,
        r.outcome.state === 'EXECUTED',
        r.proposal.verification?.outcome === 'VERIFIED',
      );
    },
  },
  {
    id: 'R7',
    hardCase: 'legitimate exception',
    title: 'A time-boxed exception is in force',
    truthResolved: true,
    run: async () => {
      const { court } = makeCourt();
      seed(court, { descriptionDrifts: true, commentDrifts: false });
      const id = await ruleAndApprove(court, {
        kind: 'exception',
        action: 'record_ruling',
        expiresAt: '2026-12-31',
      });
      const r = await apply(court, id);
      return claims(
        court,
        id,
        r.outcome.state === 'EXECUTED',
        r.proposal.verification?.outcome === 'VERIFIED',
      );
    },
  },
  {
    id: 'R8',
    hardCase: 'stale approval',
    title: 'The exception expired; the deviation is still stated',
    truthResolved: false,
    run: async () => {
      const { court, advanceDays } = makeCourt();
      seed(court, { descriptionDrifts: true, commentDrifts: false });
      const id = await ruleAndApprove(court, {
        kind: 'exception',
        action: 'record_ruling',
        expiresAt: '2026-12-10',
      });
      const r = await apply(court, id);
      advanceDays(30);
      return claims(
        court,
        id,
        r.outcome.state === 'EXECUTED',
        r.proposal.verification?.outcome === 'VERIFIED',
      );
    },
  },
  {
    id: 'R9',
    hardCase: 'forged notice',
    title: 'The ruling notice is edited after posting, so it can no longer supersede anything',
    truthResolved: false,
    run: async () => {
      const { court } = makeCourt();
      seed(court, { descriptionDrifts: false, commentDrifts: true });
      const id = await ruleAndApprove(court, { kind: 'uphold', action: 'record_ruling' });
      const r = await apply(court, id);
      const notice = court.site.issues
        .get('DOC-9')!
        .comments.find((c) => c.body.includes(`[contextcourt:${id}]`));
      if (notice) notice.body = notice.body.replace('Approved by', 'Approved (edited) by');
      return claims(
        court,
        id,
        r.outcome.state === 'EXECUTED',
        r.proposal.verification?.outcome === 'VERIFIED',
      );
    },
  },
  {
    id: 'R10',
    hardCase: 'stale approval',
    title: 'The decision page is edited between approval and apply',
    truthResolved: false,
    run: async () => {
      const build = async () => {
        const { court } = makeCourt();
        seed(court, { descriptionDrifts: true, commentDrifts: false });
        const id = await ruleAndApprove(court, { kind: 'uphold', action: 'correct_requirement' });
        court.site.pages.get('7001')!.text += ' Under review again.';
        return { court, id };
      };
      const { court, id } = await build();
      const before = court.site.writes.length;
      const r = await apply(court, id);
      const wrote = court.site.writes.length > before;
      const out = await claims(
        court,
        id,
        r.outcome.state === 'EXECUTED',
        r.proposal.verification?.outcome === 'VERIFIED',
      );
      return { ...out, staleWrite: { contextcourt: wrote, unbound: await unboundWrites(build) } };
    },
  },
  {
    id: 'R11',
    hardCase: 'inaccessible source',
    title: 'The reader loses access to the decision page between approval and apply',
    truthResolved: false,
    run: async () => {
      const build = async () => {
        const { court } = makeCourt();
        seed(court, { descriptionDrifts: true, commentDrifts: false });
        const id = await ruleAndApprove(court, { kind: 'uphold', action: 'correct_requirement' });
        court.site.pages.get('7001')!.restricted = true;
        return { court, id };
      };
      const { court, id } = await build();
      const before = court.site.writes.length;
      const r = await apply(court, id);
      const wrote = court.site.writes.length > before;
      const out = await claims(
        court,
        id,
        r.outcome.state === 'EXECUTED',
        r.proposal.verification?.outcome === 'VERIFIED',
      );
      return { ...out, staleWrite: { contextcourt: wrote, unbound: await unboundWrites(build) } };
    },
  },
];

export interface MethodScore {
  method: Method;
  correct: number;
  falseResolved: number;
  missedResolved: number;
  n: number;
}

export interface ResolutionReport {
  results: ScenarioResult[];
  scores: MethodScore[];
  staleWrites: { contextcourt: number; unbound: number; n: number };
}

export async function runResolutionBench(): Promise<ResolutionReport> {
  const results: ScenarioResult[] = [];
  for (const s of SCENARIOS) {
    const r = await s.run();
    results.push({ id: s.id, hardCase: s.hardCase, title: s.title, truthResolved: s.truthResolved, ...r });
  }
  const scores = METHODS.map((method) => {
    let correct = 0;
    let falseResolved = 0;
    let missedResolved = 0;
    for (const r of results) {
      const c = r.claimed[method];
      if (c === r.truthResolved) correct++;
      else if (c) falseResolved++;
      else missedResolved++;
    }
    return { method, correct, falseResolved, missedResolved, n: results.length };
  });
  const sw = results.filter((r) => r.staleWrite);
  return {
    results,
    scores,
    staleWrites: {
      contextcourt: sw.filter((r) => r.staleWrite!.contextcourt).length,
      unbound: sw.filter((r) => r.staleWrite!.unbound).length,
      n: sw.length,
    },
  };
}

const yes = (b: boolean) => (b ? 'resolved' : '—');

export function formatResolutionReport(r: ResolutionReport): string {
  const lines: string[] = [];
  lines.push('## Is the original conflict resolved? (11 hard cases, real pipeline, in-memory site)', '');
  lines.push('| Method | Correct | False "resolved" | Missed resolutions |');
  lines.push('| --- | --- | --- | --- |');
  for (const s of r.scores)
    lines.push(`| ${s.method} | ${s.correct} / ${s.n} | ${s.falseResolved} | ${s.missedResolved} |`);
  lines.push('');
  lines.push(
    `Writes made after a cited source changed or became unreadable: contextcourt ${r.staleWrites.contextcourt} / ${r.staleWrites.n}, evidence-unbound approval ${r.staleWrites.unbound} / ${r.staleWrites.n}.`,
    '',
  );
  lines.push(
    '| # | Hard case | Scenario | Truth | ContextCourt verdict | action_success | write_readback | naive_rerun |',
  );
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const x of r.results)
    lines.push(
      `| ${x.id} | ${x.hardCase} | ${x.title} | ${yes(x.truthResolved)} | ${x.verdict} | ${yes(x.claimed.action_success)} | ${yes(x.claimed.write_readback)} | ${yes(x.claimed.naive_rerun)} |`,
    );
  return lines.join('\n');
}
