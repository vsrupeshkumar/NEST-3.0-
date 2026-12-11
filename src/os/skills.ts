/**
 * Skills: versioned, schema-checked units of work an agent may be planned
 * onto. Each declares its agent, read/write access, whether it is
 * consequential, its timeout and retries, which output fields carry
 * untrusted source text, and (optionally) the capability that gates it.
 *
 * Skills call the product's existing functions through `OsDeps`, so the loop
 * runs the same analysis, proposal and verification code as the UI. Each
 * environment (Forge, browser sandbox, tests) supplies its own deps.
 */
import { z } from 'zod';
import type { EvidenceRecord, Finding, Proposition } from '../core/types';
import type { VerdictCertificate } from '../core/certificate';
import { verifyCertificate } from '../core/certificate';
import { planRepair, contradictionGraph } from '../core/repair';
import type { FlagDebtReport } from '../core/flagDebt';
import type { AgentRole, PolicyDecision } from './governance';
import type { TemporalGraph } from './kg';

export interface AnalysisOutcome {
  status: string;
  error?: string;
  caseId?: string;
  findings: Finding[];
  evidence: EvidenceRecord[];
  propositions: Proposition[];
  authors: Record<string, string | null>;
  skipped: Array<{ source: string; id: string; reason: string }>;
}

/** What the loop needs from the product, per environment. */
export interface OsDeps {
  analyzeIssue(tenantId: string, user: string, issueKey: string): Promise<AnalysisOutcome>;
  findings(tenantId: string): Promise<Finding[]>;
  certificate(tenantId: string, findingId: string): Promise<VerdictCertificate | null>;
  prepareProposal(
    tenantId: string,
    user: string,
    input: { caseId: string; findingId: string },
  ): Promise<{ status: string; proposalId?: string; error?: string }>;
  proposalExists(tenantId: string, proposalId: string): Promise<boolean>;
  verifyAudit(tenantId: string): Promise<{ valid: boolean; eventCount: number }>;
  flagDebt(tenantId: string): Promise<FlagDebtReport>;
  /** Which of these sources the user can read right now. */
  canRead(tenantId: string, user: string, sourceObjectIds: string[]): Promise<Set<string>>;
}

export interface SkillContext {
  tenantId: string;
  requester: string;
  runId: string;
  stepId: string;
  idempotencyKey: string;
  now: () => Date;
  deps: OsDeps;
  graph: TemporalGraph;
  /** Is this skill's variant capability on for the requester? */
  enabled: (capability: string) => boolean;
  /** Policy preview for the current plan (policy agent). */
  previewPolicy: () => Array<{ stepId: string; skill: string; decision: PolicyDecision }>;
}

/** A check that failed: never retried, fails the run. */
export class VerificationFailed extends Error {
  override readonly name = 'VerificationFailed';
  readonly nonRetryable = true;
}

export interface Skill {
  name: string;
  version: number;
  agent: AgentRole;
  access: 'read' | 'write';
  consequential: boolean;
  description: string;
  input: z.ZodType<Record<string, unknown>>;
  timeoutMs: number;
  retries: number;
  /** Output fields holding source text; they may never flow into another step's input. */
  untrustedFields: string[];
  /** Exposure: the step is denied unless this capability is on for the requester. */
  capability?: string;
  /** Variant: selects the new implementation when on for the requester (progressive rollout). */
  variantCapability?: string;
  run(input: Record<string, unknown>, ctx: SkillContext): Promise<Record<string, unknown>>;
}

const findingId = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);
const caseId = z.string().regex(/^case-[a-z0-9-]{1,60}$/);

/** Source-quality statistics of one acquisition (what the analysis read). */
export function acquisitionStats(a: AnalysisOutcome, now: Date) {
  const texts = new Map<string, number>();
  for (const e of a.evidence) texts.set(e.extractedText.trim(), (texts.get(e.extractedText.trim()) ?? 0) + 1);
  const ages = a.evidence
    .map((e) => (now.getTime() - Date.parse(e.sourceUpdatedAt || e.observedAt)) / 86_400_000)
    .filter((d) => Number.isFinite(d));
  const claimSources = new Set(a.propositions.map((p) => p.evidenceId));
  return {
    records: a.evidence.length,
    empty: a.evidence.filter((e) => e.extractedText.trim().length === 0).length,
    duplicates: [...texts.values()].reduce((t, n) => t + (n - 1), 0),
    withClaims: claimSources.size,
    skipped: a.skipped.length,
    oldestDays: ages.length ? Math.round(Math.max(...ages)) : 0,
    newestDays: ages.length ? Math.round(Math.min(...ages)) : 0,
    bySource: a.evidence.reduce<Record<string, number>>((m, e) => {
      m[e.sourceSystem] = (m[e.sourceSystem] ?? 0) + 1;
      return m;
    }, {}),
  };
}

export const SKILLS: Skill[] = [
  {
    name: 'research.analyze_issue',
    version: 1,
    agent: 'research',
    access: 'read',
    consequential: false,
    description:
      'Read the issue and its context as the requester, run the contradiction engine, ingest facts.',
    input: z.object({ issueKey: z.string() }),
    timeoutMs: 20_000,
    retries: 1,
    untrustedFields: ['statements'],
    async run(input, ctx) {
      const a = await ctx.deps.analyzeIssue(ctx.tenantId, ctx.requester, String(input.issueKey));
      if (a.status === 'ANALYSIS_FAILED') throw new Error(a.error ?? 'analysis failed');
      const ingested = await ctx.graph.ingest(ctx.tenantId, a.evidence, a.propositions, a.authors);
      const verified = a.findings.filter((f) => f.status === 'VERIFIED_CONTRADICTION');
      return {
        status: a.status,
        caseId: a.caseId ?? null,
        findingIds: a.findings.map((f) => f.findingId),
        verifiedFindingIds: verified.map((f) => f.findingId),
        quality: acquisitionStats(a, ctx.now()),
        ingested,
        statements: verified.flatMap((f) => f.competingClaims.map((c) => c.statement)),
      };
    },
  },
  {
    name: 'data.graph_context',
    version: 1,
    agent: 'data',
    access: 'read',
    consequential: false,
    description:
      'Temporal graph retrieval with provenance, re-checking that the requester can read each source.',
    input: z.object({
      issueKey: z.string().optional(),
      text: z.string().max(300).optional(),
      at: z.string().datetime().optional(),
    }),
    timeoutMs: 10_000,
    retries: 1,
    untrustedFields: ['facts'],
    async run(input, ctx) {
      const r = await ctx.graph.retrieve(
        ctx.tenantId,
        {
          issueKey: input.issueKey as string | undefined,
          text: input.text as string | undefined,
          at: input.at as string | undefined,
        },
        (ids) => ctx.deps.canRead(ctx.tenantId, ctx.requester, ids),
      );
      return {
        factCount: r.facts.length,
        conflictCount: r.conflicts.length,
        withheld: r.withheld,
        subjects: [...new Set(r.facts.map((f) => f.fact.subject))].slice(0, 10),
        facts: r.facts.slice(0, 10).map((f) => ({
          id: f.fact.id,
          subject: f.fact.subject,
          claim: `${f.fact.predicate} = ${f.fact.object}`,
          statement: f.fact.provenance.statement,
          source: f.fact.provenance.sourceObjectId,
          validFrom: f.fact.validFrom,
          validTo: f.fact.validTo,
          path: f.path,
        })),
      };
    },
  },
  {
    name: 'data.source_quality',
    version: 1,
    agent: 'data',
    access: 'read',
    consequential: false,
    description: 'Is what we read complete, fresh and free of duplicates? Low quality asks for human review.',
    input: z.object({
      stats: z.object({
        records: z.number().int(),
        empty: z.number().int(),
        duplicates: z.number().int(),
        withClaims: z.number().int(),
        skipped: z.number().int(),
        oldestDays: z.number(),
        newestDays: z.number(),
        bySource: z.record(z.string(), z.number()),
      }),
    }),
    timeoutMs: 2_000,
    retries: 0,
    untrustedFields: [],
    async run(input) {
      const s = (input as { stats: ReturnType<typeof acquisitionStats> }).stats;
      const issues: string[] = [];
      if (s.records === 0) issues.push('nothing was read');
      if (s.empty) issues.push(`${s.empty} empty record(s)`);
      if (s.duplicates) issues.push(`${s.duplicates} duplicate record(s)`);
      if (s.skipped) issues.push(`${s.skipped} source(s) unreadable for this user`);
      if (s.records > 0 && s.withClaims === 0) issues.push('no record states a claim');
      if (s.newestDays > 180) issues.push(`newest source is ${s.newestDays} days old`);
      const score = Math.max(
        0,
        1 -
          (s.records === 0 ? 1 : 0) -
          0.15 * Math.min(3, s.empty + s.duplicates) -
          0.1 * Math.min(3, s.skipped) -
          (s.records > 0 && s.withClaims === 0 ? 0.2 : 0) -
          (s.newestDays > 180 ? 0.2 : 0),
      );
      return { score: Math.round(score * 100) / 100, issues, needsReview: score < 0.6 };
    },
  },
  {
    name: 'verify.certificates',
    version: 1,
    agent: 'verification',
    access: 'read',
    consequential: false,
    description:
      'Re-derive each verified finding from its certificate alone. Any invalid certificate fails the run.',
    input: z.object({ findingIds: z.array(findingId).max(50) }),
    timeoutMs: 10_000,
    retries: 0,
    untrustedFields: [],
    async run(input, ctx) {
      const ids = input.findingIds as string[];
      let valid = 0;
      const invalid: string[] = [];
      const missing: string[] = [];
      for (const id of ids) {
        const c = await ctx.deps.certificate(ctx.tenantId, id);
        if (!c) missing.push(id);
        else if ((await verifyCertificate(c)).valid) valid += 1;
        else invalid.push(id);
      }
      if (invalid.length) throw new VerificationFailed(`invalid certificate(s): ${invalid.join(', ')}`);
      return { checked: ids.length, valid, invalid: invalid.length, missing };
    },
  },
  {
    name: 'optimize.repair_plan',
    version: 2,
    agent: 'optimization',
    access: 'read',
    consequential: false,
    variantCapability: 'repair.exact',
    description:
      'Cheapest set of statements to correct. v2: exact vertex cover; v1 (capability off): one fix per contradiction.',
    input: z.object({
      findingIds: z.array(findingId).max(200).optional(),
      caseId: caseId.nullable().optional(),
    }),
    timeoutMs: 10_000,
    retries: 0,
    untrustedFields: ['fix'],
    async run(input, ctx) {
      const scope = input.findingIds as string[] | undefined;
      const all = (await ctx.deps.findings(ctx.tenantId)).filter(
        (f) => f.status === 'VERIFIED_CONTRADICTION',
      );
      const fs = scope ? all.filter((f) => scope.includes(f.findingId)) : all;
      const exact = ctx.enabled('repair.exact');
      let fix: Array<{ evidenceId: string; statement: string; weight: number; resolves: string[] }>;
      let cost: number;
      let optimal: boolean;
      if (exact) {
        const p = planRepair(fs);
        fix = p.fix.map((n) => ({
          evidenceId: n.evidenceId,
          statement: n.statement,
          weight: n.weight,
          resolves: n.resolves,
        }));
        cost = p.cost;
        optimal = p.optimal;
      } else {
        // v1: correct the cheaper side of each contradiction separately.
        const { nodes, edges } = contradictionGraph(fs);
        const byId = new Map(nodes.map((n) => [n.id, n]));
        const chosen = new Map<
          string,
          { evidenceId: string; statement: string; weight: number; resolves: string[] }
        >();
        for (const e of edges) {
          const a = byId.get(e.a)!;
          const b = byId.get(e.b)!;
          const n = a.weight <= b.weight ? a : b;
          const cur = chosen.get(n.id) ?? {
            evidenceId: n.evidenceId,
            statement: n.statement,
            weight: n.weight,
            resolves: [],
          };
          cur.resolves.push(...e.findingId.split(','));
          chosen.set(n.id, cur);
        }
        fix = [...chosen.values()];
        cost = fix.reduce((t, n) => t + n.weight, 0);
        optimal = false;
      }
      const first = fix[0]?.resolves[0] ?? null;
      return {
        version: exact ? 2 : 1,
        cost,
        optimal,
        fixCount: fix.length,
        fix,
        target: first && input.caseId ? { caseId: input.caseId, findingId: first } : null,
      };
    },
  },
  {
    name: 'exec.draft_remediation',
    version: 1,
    agent: 'execution',
    access: 'write',
    consequential: true,
    description:
      'Draft a remediation proposal into the Review queue. A second person still approves it before Jira changes.',
    input: z.object({ caseId, findingId }),
    timeoutMs: 10_000,
    retries: 1,
    untrustedFields: [],
    async run(input, ctx) {
      const r = await ctx.deps.prepareProposal(ctx.tenantId, ctx.requester, {
        caseId: String(input.caseId),
        findingId: String(input.findingId),
      });
      if (r.status !== 'OK' || !r.proposalId) throw new Error(r.error ?? r.status);
      return { proposalId: r.proposalId };
    },
  },
  {
    name: 'verify.draft_exists',
    version: 1,
    agent: 'verification',
    access: 'read',
    consequential: false,
    description: 'Check, independently of the drafting step, that the proposal is really in the queue.',
    input: z.object({ proposalId: z.string().min(1).max(120) }),
    timeoutMs: 5_000,
    retries: 1,
    untrustedFields: [],
    async run(input, ctx) {
      const ok = await ctx.deps.proposalExists(ctx.tenantId, String(input.proposalId));
      if (!ok) throw new VerificationFailed(`proposal ${String(input.proposalId)} is not in the queue`);
      return { present: true };
    },
  },
  {
    name: 'verify.audit_chain',
    version: 1,
    agent: 'verification',
    access: 'read',
    consequential: false,
    description: 'Verify the tamper-evident audit chain end to end.',
    input: z.object({}),
    timeoutMs: 15_000,
    retries: 1,
    untrustedFields: [],
    async run(_input, ctx) {
      const r = await ctx.deps.verifyAudit(ctx.tenantId);
      if (!r.valid) throw new VerificationFailed('audit chain does not verify');
      return r;
    },
  },
  {
    name: 'monitor.health',
    version: 1,
    agent: 'monitoring',
    access: 'read',
    consequential: false,
    description: 'Flag debt and open temporal conflicts across the tenant.',
    input: z.object({}),
    timeoutMs: 10_000,
    retries: 1,
    untrustedFields: [],
    async run(_input, ctx) {
      const debt = await ctx.deps.flagDebt(ctx.tenantId);
      const conflicts = await ctx.graph.conflicts(ctx.tenantId, { at: ctx.now().toISOString() });
      return {
        flagDebt: debt.items.length,
        flagDebtHigh: debt.items.filter((i) => i.severity === 'HIGH').length,
        openConflicts: conflicts.length,
        conflictSubjects: [...new Set(conflicts.map((c) => c.a.subject))].slice(0, 10),
      };
    },
  },
  {
    name: 'policy.review_plan',
    version: 1,
    agent: 'policy',
    access: 'read',
    consequential: false,
    description: 'Dry-run the whole plan through policy before anything with side effects runs.',
    input: z.object({}),
    timeoutMs: 2_000,
    retries: 0,
    untrustedFields: [],
    async run(_input, ctx) {
      const preview = ctx.previewPolicy();
      const denied = preview.filter((p) => p.decision.effect === 'deny');
      if (denied.length)
        throw new VerificationFailed(
          `plan violates policy: ${denied.map((d) => `${d.stepId} (${d.decision.reason})`).join('; ')}`,
        );
      return {
        steps: preview.length,
        needApproval: preview.filter((p) => p.decision.effect === 'require_approval').map((p) => p.stepId),
      };
    },
  },
];

export const SKILL_BY_NAME = new Map(SKILLS.map((s) => [s.name, s]));
