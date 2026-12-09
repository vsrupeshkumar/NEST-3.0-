/**
 * Decision Labs service: Decision Experiments, Knowledge Continuity and Case
 * Rooms, on Forge storage, behind the same rules as the rest of ContextCourt.
 *
 * Used by the resolvers (Custom UI), the Rovo actions and the analysis
 * pipeline. Storage, clock and transports are injected so integration tests
 * run the real logic over a fake KVS.
 */
import {
  approveLaunch,
  designExperiment,
  readExperiment,
  recordDecision,
  rejectLaunch,
  requestLaunch,
  stopExperiment,
  type Experiment,
  type ExperimentContract,
  type ExperimentReadout,
  type Observations,
} from '../core/experiments';
import {
  buildRadar,
  eventsFromRecords,
  simulateHandover,
  type AuthoredRecord,
  type ContinuityRadar,
  type HandoverPlan,
  type KnowledgeEvent,
} from '../core/continuity';
import {
  dispatch,
  fileMotion,
  openRoom,
  post,
  rule,
  verifyRoom,
  type AgentTools,
  type Room,
} from '../core/room';
import { normalizeEvidence } from '../core/normalizer';
import { digestPayload, sha256Hex } from '../core/digest';
import { recordAuditEvent, type AuditSink } from '../audit/auditLog';
import { KvsAuditRepository, type AuditSinkLike } from '../storage/auditStore';
import { KvsCaseRepository, type KvsLike } from '../storage/caseStore';
import { setMany } from '../storage/batch';
import { KvsLabRepository, type StoredObservations } from '../storage/labStore';
import { InAppFlagProvider, type FlagLaunchPlan, type FlagsmithAdapter } from '../integrations/flags';
import type { EvidenceRecord, Finding } from '../core/types';
import { labelStats, type FindingLabel, type LabelStats, type StoredLabel } from '../core/labels';
import type { JiraIssue } from '../integrations/jira';
import {
  verifyCertificate,
  type CertificateVerification,
  type VerdictCertificate,
} from '../core/certificate';
import { planRepair, type RepairPlan } from '../core/repair';
import { scanFlagDebt, type FlagDebtReport } from '../core/flagDebt';
import { survivalObservations, survivalReport, type SurvivalReport } from '../core/survival';

export class LabsError extends Error {
  constructor(
    public readonly code: 'NOT_FOUND' | 'INVALID_INPUT' | 'FORBIDDEN' | 'CONFLICT',
    message: string,
  ) {
    super(message);
    this.name = 'LabsError';
  }
}

export interface LabsDeps {
  kvs: KvsLike & AuditSinkLike;
  audit?: AuditSink;
  now?: () => Date;
  /** Configured only when the admin set FLAGSMITH_API_KEY and FLAGSMITH_PROJECT_ID. */
  flagsmith?: FlagsmithAdapter | null;
}

export class LabsService {
  readonly repo: KvsLabRepository;
  private readonly audit: AuditSink;
  private readonly now: () => Date;
  constructor(private readonly deps: LabsDeps) {
    this.repo = new KvsLabRepository(deps.kvs);
    this.audit = deps.audit ?? new KvsAuditRepository(deps.kvs);
    this.now = deps.now ?? (() => new Date());
  }

  private async log(
    tenantId: string,
    actor: string,
    action: string,
    target: string,
    detail: unknown,
    evidence: string[] = [],
  ) {
    await recordAuditEvent(
      this.audit,
      {
        tenantId,
        actor,
        action,
        target,
        result: 'success',
        linkedEvidenceIds: evidence,
        requestFingerprint: await digestPayload({ action, actor, target, detail }),
      },
      this.now(),
    );
  }

  // -------------------------------------------------------------------------
  // Decision Experiments
  // -------------------------------------------------------------------------

  async design(
    tenantId: string,
    userId: string,
    contract: ExperimentContract,
    linkedIssueKey: string | null,
  ): Promise<Experiment> {
    const now = this.now();
    const id = `exp_${contract.flagKey.replace(/[^a-z0-9]/g, '')}_${now.getTime().toString(36)}`;
    let e: Experiment;
    try {
      e = await designExperiment({ id, tenantId, contract, author: userId, linkedIssueKey, now });
    } catch (err) {
      throw new LabsError('INVALID_INPUT', (err as Error).message);
    }
    e = requestLaunch(e);
    await this.repo.putExperiment(e);
    await this.log(tenantId, userId, 'experiment_designed', e.id, { digest: e.contractDigest });
    return e;
  }

  async get(tenantId: string, id: string): Promise<Experiment> {
    const e = await this.repo.getExperiment(tenantId, id);
    if (!e) throw new LabsError('NOT_FOUND', 'experiment not found');
    return e;
  }

  async list(tenantId: string): Promise<Experiment[]> {
    return (await this.repo.listExperiments(tenantId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** A second person approves or rejects the launch. Returns the flag plan on approval. */
  async decideLaunch(
    tenantId: string,
    userId: string,
    id: string,
    approve: boolean,
  ): Promise<{ experiment: Experiment; plan: FlagLaunchPlan | null }> {
    const e = await this.get(tenantId, id);
    if (userId === e.author) throw new LabsError('FORBIDDEN', 'the author cannot decide their own launch');
    let next: Experiment;
    try {
      next = approve ? approveLaunch(e, userId, this.now()) : rejectLaunch(e, userId);
    } catch (err) {
      throw new LabsError('CONFLICT', (err as Error).message);
    }
    let plan: FlagLaunchPlan | null = null;
    if (approve) {
      // With Flagsmith configured the approval READS the flag and seals a
      // plan; writing it is a separate step only the approver can take.
      const fs = this.deps.flagsmith ?? null;
      if (fs) {
        const found = await fs.getFlag(next.contract.flagKey);
        if (found.state === 'UNAVAILABLE' || found.state === 'INVALID_RESPONSE') {
          throw new LabsError('CONFLICT', `Flagsmith: ${found.detail}`);
        }
        try {
          plan = await fs.planLaunch(next, found.state === 'OK' ? found.data : null);
        } catch (err) {
          throw new LabsError('CONFLICT', (err as Error).message);
        }
      } else {
        plan = await new InAppFlagProvider().planLaunch(next);
      }
      next = {
        ...next,
        flag: {
          provider: plan.provider,
          planDigest: plan.planDigest,
          applied: plan.provider === 'in-app',
          appliedAt: plan.provider === 'in-app' ? this.now().toISOString() : null,
          detail: plan.writes.map((w) => `${w.method} ${w.path}`).join('; '),
        },
      };
      await this.deps.kvs.set(`expplan:${tenantId}:${id}`, { tenantId, plan });
    }
    await this.repo.putExperiment(next);
    await this.log(
      tenantId,
      userId,
      approve ? 'experiment_launch_approved' : 'experiment_launch_rejected',
      id,
      {
        contractDigest: e.contractDigest,
        planDigest: plan?.planDigest ?? null,
      },
    );
    return { experiment: next, plan };
  }

  /** Apply the sealed Flagsmith plan. Only the person who approved the launch may. */
  async applyFlagPlan(tenantId: string, userId: string, id: string): Promise<Experiment> {
    const e = await this.get(tenantId, id);
    const fs = this.deps.flagsmith ?? null;
    if (!fs) throw new LabsError('CONFLICT', 'Flagsmith is not configured for this site');
    if (!e.launchBinding || e.launchBinding.approverUserId !== userId) {
      throw new LabsError('FORBIDDEN', 'only the person who approved the launch can apply it');
    }
    if (!e.flag || e.flag.provider !== 'flagsmith' || e.flag.applied)
      throw new LabsError('CONFLICT', 'no unapplied Flagsmith plan');
    const stored = (await this.deps.kvs.get(`expplan:${tenantId}:${id}`)) as
      { tenantId: string; plan: FlagLaunchPlan } | undefined;
    if (!stored || stored.tenantId !== tenantId || stored.plan.planDigest !== e.flag.planDigest) {
      throw new LabsError('CONFLICT', 'stored plan does not match the approved plan');
    }
    let out;
    try {
      out = await fs.applyLaunch(stored.plan, e.launchBinding, this.now());
    } catch (err) {
      throw new LabsError('FORBIDDEN', (err as Error).message);
    }
    if (out.state !== 'OK')
      throw new LabsError('CONFLICT', `Flagsmith: ${(out as { detail?: string }).detail ?? out.state}`);
    const next: Experiment = {
      ...e,
      flag: { ...e.flag, applied: true, appliedAt: this.now().toISOString() },
    };
    await this.repo.putExperiment(next);
    await this.log(tenantId, userId, 'experiment_flag_applied', id, { planDigest: e.flag.planDigest });
    return next;
  }

  async recordObservations(
    tenantId: string,
    userId: string,
    id: string,
    observations: Observations,
    source: StoredObservations['source'],
  ): Promise<StoredObservations> {
    const e = await this.get(tenantId, id);
    if (e.state !== 'RUNNING' && e.state !== 'STOPPED')
      throw new LabsError('CONFLICT', `experiment is ${e.state}`);
    const keys = new Set(e.contract.variants.map((v) => v.key));
    for (const k of Object.keys(observations.primary.arms)) {
      if (!keys.has(k)) throw new LabsError('INVALID_INPUT', `unknown variant ${k}`);
    }
    const stored: StoredObservations = {
      tenantId,
      experimentId: id,
      observations,
      recordedBy: userId,
      recordedAt: this.now().toISOString(),
      source,
    };
    await this.repo.putObservations(stored);
    await this.log(tenantId, userId, 'experiment_observations_recorded', id, { source, observations });
    return stored;
  }

  async readout(
    tenantId: string,
    id: string,
  ): Promise<{
    experiment: Experiment;
    readout: ExperimentReadout;
    observations: StoredObservations | null;
  }> {
    const e = await this.get(tenantId, id);
    const obs = await this.repo.getObservations(tenantId, id);
    const readout = await readExperiment(e, obs?.observations ?? { primary: { arms: {} }, guardrails: {} });
    return { experiment: e, readout, observations: obs };
  }

  async stop(tenantId: string, userId: string, id: string): Promise<Experiment> {
    const e = await this.get(tenantId, id);
    let next: Experiment;
    try {
      next = stopExperiment(e, this.now());
    } catch (err) {
      throw new LabsError('CONFLICT', (err as Error).message);
    }
    await this.repo.putExperiment(next);
    await this.log(tenantId, userId, 'experiment_stopped', id, {});
    return next;
  }

  /** Record the verified winner as a decision (decider ≠ author). */
  async decide(tenantId: string, userId: string, id: string): Promise<Experiment> {
    const { experiment, readout } = await this.readout(tenantId, id);
    if (readout.verdict !== 'VERIFIED_WINNER')
      throw new LabsError('CONFLICT', `no verified winner (${readout.verdict})`);
    let next: Experiment;
    try {
      next = await recordDecision(experiment, readout, userId, this.now());
    } catch (err) {
      throw new LabsError(
        err instanceof Error && err.name === 'SelfApprovalError' ? 'FORBIDDEN' : 'CONFLICT',
        (err as Error).message,
      );
    }
    await this.repo.putExperiment(next);
    await this.log(tenantId, userId, 'experiment_decision_recorded', id, {
      statement: next.decision!.statement,
    });
    return next;
  }

  /**
   * Decided experiments linked to an issue, as evidence for the drift engine.
   * The decision sentence is what the normalizer reads; the record says
   * exactly where it came from.
   */
  async decisionEvidence(tenantId: string, issueKey: string, viewerId: string): Promise<EvidenceRecord[]> {
    const decided = (await this.repo.listExperiments(tenantId)).filter(
      (e) => e.state === 'DECIDED' && e.decision && e.linkedIssueKey === issueKey,
    );
    const out: EvidenceRecord[] = [];
    for (const e of decided.slice(0, 5)) {
      out.push({
        id: `ev_exp-${e.id.replace(/[^A-Za-z0-9]/g, '-')}`,
        tenantId,
        sourceSystem: 'manual',
        sourceObjectId: `experiment:${e.id}`,
        canonicalUrl: null,
        extractedText: e.decision!.statement,
        sourceVersion: e.decision!.decidedAt,
        observedAt: this.now().toISOString(),
        sourceUpdatedAt: e.decision!.decidedAt,
        contentDigest: await sha256Hex(`${e.id}:${e.decision!.statement}`),
        accessContext: { userId: viewerId, retrievedVia: 'manual' },
        extractionMethod: 'manual_entry',
        verification: 'verified',
        staleness: 'current',
      });
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Knowledge Continuity
  // -------------------------------------------------------------------------

  /** Attribute each evidence record to its author from the issues it came from. */
  static authoredRecords(evidence: EvidenceRecord[], issues: JiraIssue[]): AuthoredRecord[] {
    const byKey = new Map(issues.map((i) => [i.key, i]));
    return evidence.map((ev) => {
      const [key, , idx] = ev.sourceObjectId.split(':');
      const issue = key ? byKey.get(key) : undefined;
      let author: string | null = null;
      if (issue && ev.sourceObjectId.includes(':comment:'))
        author = issue.comments[Number(idx)]?.author || null;
      else if (issue && ev.sourceObjectId === issue.key) author = issue.reporter || null;
      return { evidence: ev, author };
    });
  }

  async captureKnowledge(tenantId: string, issueKey: string, records: AuthoredRecord[]): Promise<number> {
    const events = eventsFromRecords(records, normalizeEvidence);
    await this.repo.putKnowledge({ tenantId, issueKey, events, updatedAt: this.now().toISOString() });
    return events.length;
  }

  async radar(tenantId: string): Promise<ContinuityRadar & { issuesRead: number }> {
    const snaps = await this.repo.listKnowledge(tenantId);
    const seen = new Set<string>();
    const events: KnowledgeEvent[] = [];
    for (const s of snaps) {
      for (const e of s.events) {
        const k = `${e.person}|${e.subject}|${e.evidenceId}|${e.kind}`;
        if (seen.has(k)) continue;
        seen.add(k);
        events.push(e);
      }
    }
    return { ...buildRadar(events, this.now()), issuesRead: snaps.length };
  }

  async handover(tenantId: string, userId: string, person: string): Promise<HandoverPlan> {
    const plan = simulateHandover(await this.radar(tenantId), person);
    await this.log(tenantId, userId, 'handover_simulated', `person:${person}`, {
      affected: plan.affected.length,
    });
    return plan;
  }

  // -------------------------------------------------------------------------
  // Case Rooms
  // -------------------------------------------------------------------------

  static roomIdFor(topic: string): string {
    return `room-${topic.toLowerCase().replace(/[^a-z0-9-]/g, '-')}`.slice(0, 80);
  }

  async room(tenantId: string, topic: string): Promise<Room> {
    const id = LabsService.roomIdFor(topic);
    return (await this.repo.getRoom(tenantId, id)) ?? openRoom(id, tenantId, topic);
  }

  /** Issue key a room topic refers to: "case-pay-142" → "PAY-142"; "PAY-142" → "PAY-142". */
  static issueOf(topic: string): string | null {
    const raw = topic.startsWith('case-') ? topic.slice(5) : topic;
    const k = raw.toUpperCase();
    return /^[A-Z][A-Z0-9]*-\d+$/.test(k) ? k : null;
  }

  private async findingsFor(tenantId: string, topic: string): Promise<Finding[]> {
    const issueKey = LabsService.issueOf(topic);
    if (!issueKey) return [];
    const c = await new KvsCaseRepository(this.deps.kvs).get(tenantId, `case-${issueKey.toLowerCase()}`);
    if (!c) return [];
    const out: Finding[] = [];
    for (const id of c.findingIds.slice(-10)) {
      const f = (await this.deps.kvs.get(`finding:${tenantId}:${id}`)) as Finding | undefined;
      if (f && f.tenantId === tenantId) out.push(f);
    }
    return out;
  }

  /** Every reference the room can cite. */
  async resolver(tenantId: string, topic: string): Promise<(ref: string) => boolean> {
    const refs = new Set<string>();
    const issueKey = LabsService.issueOf(topic);
    if (issueKey) refs.add(`case-${issueKey.toLowerCase()}`);
    for (const f of await this.findingsFor(tenantId, topic)) {
      refs.add(f.findingId);
      for (const id of f.supportingEvidenceIds) refs.add(id);
    }
    for (const e of await this.repo.listExperiments(tenantId)) refs.add(`experiment:${e.id}`);
    for (const s of await this.repo.listKnowledge(tenantId)) refs.add(`knowledge:${s.issueKey}`);
    return (ref) => refs.has(ref);
  }

  /** The three room agents: deterministic, read-only, every answer cited. */
  tools(tenantId: string): AgentTools {
    return {
      investigator: async (_q, room) => {
        const findings = (await this.findingsFor(tenantId, room.topic)).filter(
          (f) => f.status === 'VERIFIED_CONTRADICTION',
        );
        if (findings.length === 0) {
          return {
            kind: 'gap',
            text: 'No verified contradiction is stored for this topic. Analyze the issue first.',
            citations: [],
          };
        }
        const f = findings[findings.length - 1]!;
        const issueKey = LabsService.issueOf(room.topic) ?? room.topic;
        return {
          kind: 'finding',
          text: `${f.type.replace(/_/g, ' ')} (${f.severity}): ${f.competingClaims.map((c) => `“${c.statement}”`).join(' vs ')}.`,
          citations: f.supportingEvidenceIds,
          motion: {
            kind: 'remediation',
            target: issueKey,
            summary: `Prepare one remediation for ${f.findingId}; it still needs a second person's approval in Review.`,
            citations: f.supportingEvidenceIds,
          },
        };
      },
      analyst: async (_q, room) => {
        const issueKey = LabsService.issueOf(room.topic);
        const linked = (await this.repo.listExperiments(tenantId)).filter(
          (e) => (issueKey && e.linkedIssueKey === issueKey) || room.topic === e.id,
        );
        if (linked.length === 0)
          return { kind: 'gap', text: 'No experiment is linked to this topic.', citations: [] };
        const e = linked[0]!;
        const { readout } = await this.readout(tenantId, e.id);
        const text =
          readout.verdict === 'VERIFIED_WINNER'
            ? `${e.contract.flagKey}: variant ${readout.winner} wins on ${e.contract.primaryMetric} (always-valid p = ${readout.alwaysValidP.toFixed(4)}).`
            : `${e.contract.flagKey}: ${readout.verdict.replace(/_/g, ' ').toLowerCase()} — ${readout.explanation}`;
        return {
          kind: 'finding',
          text,
          citations: [`experiment:${e.id}`],
          ...(readout.verdict === 'VERIFIED_WINNER' && e.state !== 'DECIDED'
            ? {
                motion: {
                  kind: 'record_decision' as const,
                  target: e.id,
                  summary: `Record variant ${readout.winner} as the decision for ${e.contract.subject}.`,
                  citations: [`experiment:${e.id}`],
                },
              }
            : {}),
        };
      },
      steward: async (_q, room) => {
        const issueKey = LabsService.issueOf(room.topic);
        const radar = await this.radar(tenantId);
        const subjects = radar.subjects.filter((s) => issueKey && s.sources.includes(issueKey));
        if (subjects.length === 0)
          return { kind: 'gap', text: 'No knowledge has been read for this topic yet.', citations: [] };
        const worst = subjects[0]!;
        const holders = worst.knowers.map((k) => k.person).join(', ') || 'nobody';
        const cite = [`knowledge:${issueKey}`];
        return {
          kind: 'finding',
          text: `“${worst.subject}”: bus factor ${worst.busFactor} (${holders}), ${worst.documented ? 'documented' : 'not documented'} — ${worst.risk}.`,
          citations: cite,
          ...(worst.risk === 'critical'
            ? {
                motion: {
                  kind: 'handover' as const,
                  target: worst.subject,
                  summary: `Write a decision page for “${worst.subject}” and name a second holder.`,
                  citations: cite,
                },
              }
            : {}),
        };
      },
    };
  }

  async postMessage(tenantId: string, userId: string, topic: string, text: string): Promise<Room> {
    const resolves = await this.resolver(tenantId, topic);
    const room = await this.room(tenantId, topic);
    const now = this.now();
    let posted;
    try {
      posted = await post(room, { author: { kind: 'human', id: userId }, kind: 'say', text, now }, resolves);
    } catch (err) {
      throw new LabsError('INVALID_INPUT', (err as Error).message);
    }
    const next = await dispatch(posted.room, posted.message, this.tools(tenantId), resolves, now);
    await this.repo.putRoom(next);
    return next;
  }

  async fileMotion(
    tenantId: string,
    userId: string,
    topic: string,
    motion: {
      kind: 'remediation' | 'launch_experiment' | 'record_decision' | 'handover';
      target: string;
      summary: string;
      citations: string[];
    },
  ): Promise<Room> {
    const resolves = await this.resolver(tenantId, topic);
    try {
      const { room } = await fileMotion(
        await this.room(tenantId, topic),
        { filedBy: { kind: 'human', id: userId }, sponsor: userId, ...motion, now: this.now() },
        resolves,
      );
      await this.repo.putRoom(room);
      return room;
    } catch (err) {
      throw new LabsError('INVALID_INPUT', (err as Error).message);
    }
  }

  async ruleOnMotion(
    tenantId: string,
    userId: string,
    topic: string,
    motionId: string,
    grant: boolean,
    reason?: string,
  ): Promise<Room> {
    const room = await this.room(tenantId, topic);
    let ruled;
    try {
      ruled = await rule(room, {
        motionId,
        by: { kind: 'human', id: userId },
        grant,
        reason,
        now: this.now(),
      });
    } catch (err) {
      const e = err as Error & { rule?: string };
      throw new LabsError(
        e.rule === 'sponsor_cannot_rule' || e.rule === 'agent_cannot_rule' ? 'FORBIDDEN' : 'CONFLICT',
        e.message,
      );
    }
    await this.repo.putRoom(ruled.room);
    await this.log(
      tenantId,
      userId,
      grant ? 'room_motion_granted' : 'room_motion_denied',
      motionId,
      { kind: ruled.motion.kind, target: ruled.motion.target },
      ruled.motion.citations,
    );
    return ruled.room;
  }

  // -------------------------------------------------------------------------
  // Finding labels: the team's own precision measurement
  // -------------------------------------------------------------------------

  /** Record (or change) this person's label on a stored finding. */
  async labelFinding(
    tenantId: string,
    userId: string,
    findingId: string,
    label: FindingLabel,
  ): Promise<StoredLabel> {
    const f = (await this.deps.kvs.get(`finding:${tenantId}:${findingId}`)) as Finding | undefined;
    if (!f || f.tenantId !== tenantId) throw new LabsError('NOT_FOUND', 'finding not found for this tenant');
    const stored: StoredLabel = {
      tenantId,
      findingId,
      type: f.type,
      status: f.status,
      label,
      labeledBy: userId,
      labeledAt: this.now().toISOString(),
    };
    await this.deps.kvs.set(`label:${tenantId}:${findingId}:${await sha256Hex(userId)}`, stored);
    await this.log(tenantId, userId, 'finding_labeled', findingId, { label, type: f.type });
    return stored;
  }

  // -------------------------------------------------------------------------
  // Proofs: verdict certificates, minimal repair, decision survival
  // -------------------------------------------------------------------------

  async storeCertificates(tenantId: string, certs: VerdictCertificate[]): Promise<number> {
    await setMany(
      this.deps.kvs,
      certs
        .filter((c) => c.tenantId === tenantId)
        .map((c) => ({ key: `cert:${tenantId}:${c.findingId}`, value: c })),
    );
    return certs.length;
  }

  /** A finding's certificate, re-verified on read. */
  async certificate(
    tenantId: string,
    findingId: string,
  ): Promise<{ certificate: VerdictCertificate; verification: CertificateVerification } | null> {
    const c = (await this.deps.kvs.get(`cert:${tenantId}:${findingId}`)) as VerdictCertificate | undefined;
    if (!c || c.tenantId !== tenantId) return null;
    return { certificate: c, verification: await verifyCertificate(c) };
  }

  private async scan<T>(prefix: string): Promise<T[]> {
    const out: T[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.deps.kvs
        .query()
        .where('key', { beginsWith: prefix })
        .cursor(cursor)
        .limit(50)
        .getMany<T>();
      for (const it of page.results) if (it.value) out.push(it.value);
      cursor = page.nextCursor;
    } while (cursor);
    return out;
  }

  /** Stored findings of this tenant (tenant-checked). */
  async findings(tenantId: string): Promise<Finding[]> {
    return (await this.scan<Finding>(`finding:${tenantId}:`)).filter(
      (f) =>
        f.tenantId === tenantId && Array.isArray(f.competingClaims) && Array.isArray(f.supportingEvidenceIds),
    );
  }

  async certificates(tenantId: string): Promise<VerdictCertificate[]> {
    return (await this.scan<VerdictCertificate>(`cert:${tenantId}:`)).filter((c) => c.tenantId === tenantId);
  }

  async repairPlan(tenantId: string): Promise<RepairPlan & { verifiedFindings: number }> {
    const fs = (await this.findings(tenantId)).filter((f) => f.status === 'VERIFIED_CONTRADICTION');
    return { ...planRepair(fs), verifiedFindings: fs.length };
  }

  /** Flags that outlived their decision, from the register and recorded exposures. */
  async flagDebt(tenantId: string): Promise<FlagDebtReport> {
    const experiments = await this.repo.listExperiments(tenantId);
    const samples: Record<string, number> = {};
    for (const e of experiments) {
      if (e.state !== 'RUNNING') continue;
      const o = await this.repo.getObservations(tenantId, e.id);
      const arms = o ? Object.values(o.observations.primary.arms) : [];
      if (arms.length) samples[e.id] = Math.min(...arms.map((a) => a.n));
    }
    return scanFlagDebt(experiments, this.now(), samples);
  }

  async survival(tenantId: string): Promise<SurvivalReport> {
    const events = (await this.repo.listKnowledge(tenantId)).flatMap((s) => s.events);
    const drift: string[] = [];
    const obs = survivalObservations(events, await this.findings(tenantId), this.now(), drift);
    return survivalReport(obs, new Set(drift).size);
  }

  async labels(tenantId: string): Promise<StoredLabel[]> {
    const out: StoredLabel[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.deps.kvs
        .query()
        .where('key', { beginsWith: `label:${tenantId}:` })
        .cursor(cursor)
        .limit(50)
        .getMany<StoredLabel>();
      for (const it of page.results) if (it.value?.tenantId === tenantId) out.push(it.value);
      cursor = page.nextCursor;
    } while (cursor);
    return out;
  }

  async labelStats(
    tenantId: string,
    userId?: string,
  ): Promise<LabelStats & { mine: Record<string, FindingLabel> }> {
    const all = await this.labels(tenantId);
    const mine: Record<string, FindingLabel> = {};
    for (const l of all) if (userId && l.labeledBy === userId) mine[l.findingId] = l.label;
    return { ...labelStats(all), mine };
  }

  async verifyRoom(tenantId: string, topic: string) {
    return verifyRoom(await this.room(tenantId, topic));
  }
}
