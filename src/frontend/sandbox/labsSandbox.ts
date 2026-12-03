/**
 * Decision Labs sandbox: the SAME validated core the Forge resolvers use
 * (src/labs/core.ts → LabsService → src/core/*), running in the browser over
 * an in-memory store. Nothing calls live Jira or a flag provider.
 *
 * Three sandbox personas make separation of duties visible: whoever designs
 * an experiment cannot approve its launch or decide it, and whoever sponsors
 * a room motion cannot rule on it — the engine refuses, it is not hidden.
 */
import { labsCore } from '../../labs/core';
import { binomial, mulberry32 } from '../../core/stats';
import { simulateTraffic } from '../../core/experiments';
import type { AuthoredRecord } from '../../core/continuity';
import type { EvidenceRecord } from '../../core/types';
import { getSandboxCase, getSandboxCertificate, listSandboxCases, runSandboxAnalysis } from './sandboxEngine';
import { analyze } from '../../core/contradiction';
import { normalizeAll } from '../../core/normalizer';
import { certifyFindings } from '../../core/certificate';

export const LABS_TENANT = 'sandbox';

export const LABS_PERSONAS = [
  { id: 'sandbox-analyst', label: 'Analyst (designs, sponsors)' },
  { id: 'sandbox-reviewer', label: 'Reviewer (approves, rules)' },
  { id: 'sandbox-lead', label: 'Lead (records data, administers)' },
] as const;

/** In-memory KVS with the query surface the repositories use. */
class MemoryKvs {
  data = new Map<string, unknown>();
  async set(key: string, value: unknown) {
    this.data.set(key, JSON.parse(JSON.stringify(value)));
    return value;
  }
  async get(key: string) {
    const v = this.data.get(key);
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  }
  async delete(key: string) {
    return this.data.delete(key);
  }
  query() {
    const data = this.data;
    let prefix = '';
    const q = {
      where(_p: 'key', c: { beginsWith?: string }) {
        prefix = c.beginsWith ?? '';
        return q;
      },
      cursor(_c?: string) {
        return q;
      },
      limit(_n?: number) {
        return q;
      },
      getMany: async <T>() => ({
        results: [...data.entries()]
          .filter(([k]) => k.startsWith(prefix))
          .map(([key, value]) => ({ key, value: JSON.parse(JSON.stringify(value)) as T })),
        nextCursor: undefined as string | undefined,
      }),
    };
    return q;
  }
}

const store = new MemoryKvs();
const core = labsCore(store as never);

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function ev(
  id: string,
  objectId: string,
  text: string,
  at: string,
  source: 'jira' | 'confluence' = 'jira',
): EvidenceRecord {
  return {
    id,
    tenantId: LABS_TENANT,
    sourceSystem: source,
    sourceObjectId: objectId,
    canonicalUrl: null,
    extractedText: text,
    sourceVersion: at,
    observedAt: at,
    sourceUpdatedAt: at,
    contentDigest: id,
    accessContext: { userId: 'sandbox-analyst', retrievedVia: source },
    extractionMethod: 'api_field',
    verification: 'unverified',
    staleness: 'current',
  };
}

/** A small fictional org: who stated which rule, and who only commented. */
const ORG: Array<{ issue: string; records: AuthoredRecord[] }> = [
  {
    issue: 'PAY-142',
    records: [
      {
        evidence: ev(
          'k1',
          'PAY-142',
          'High-value transfers require approval from the controller before release.',
          '2026-11-02T00:00:00Z',
        ),
        author: 'Dana',
      },
      {
        evidence: ev('k2', 'PAY-142:comment:0', 'Any update on this?', '2026-11-20T00:00:00Z'),
        author: 'Pat',
      },
      {
        evidence: ev('k3', 'PAY-142:comment:1', 'Bumping this again.', '2026-11-25T00:00:00Z'),
        author: 'Pat',
      },
      {
        evidence: ev(
          'k11',
          'PAY-142:comment:2',
          'High-value transfers do not require approval from the controller.',
          '2026-11-26T00:00:00Z',
        ),
        author: 'Pat',
      },
      {
        evidence: ev(
          'k16',
          'PAY-142:comment:3',
          'High-value transfers do not require approval from the controller.',
          '2026-11-28T00:00:00Z',
        ),
        author: 'Ravi',
      },
      {
        evidence: ev(
          'k17',
          'PAY-142:comment:4',
          'High-value transfers do not require approval from the controller.',
          '2026-11-30T00:00:00Z',
        ),
        author: 'Kim',
      },
    ],
  },
  {
    issue: 'OPS-12',
    records: [
      {
        evidence: ev(
          'k4',
          'OPS-12',
          'The payments service is owned by the Core team.',
          '2026-10-15T00:00:00Z',
        ),
        author: 'Lee',
      },
      {
        evidence: ev(
          'k5',
          'OPS-12:comment:0',
          'Confirmed: the payments service is owned by the Core team.',
          '2026-11-01T00:00:00Z',
        ),
        author: 'Kim',
      },
      {
        evidence: ev(
          'k13',
          'OPS-12:comment:1',
          'The payments service is owned by the Platform team.',
          '2026-11-22T00:00:00Z',
        ),
        author: 'Ravi',
      },
    ],
  },
  {
    issue: 'FIN-300',
    records: [
      {
        evidence: ev(
          'k6',
          'FIN-300:comment:0',
          'Vendor payments require a second approval from procurement.',
          '2026-11-12T00:00:00Z',
        ),
        author: 'Dana',
      },
      { evidence: ev('k7', 'FIN-300:comment:1', 'Thanks!', '2026-11-13T00:00:00Z'), author: 'Pat' },
      {
        evidence: ev(
          'k8',
          'FIN-300:comment:2',
          'Refunds above $500 require finance approval.',
          '2026-11-14T00:00:00Z',
        ),
        author: 'Ravi',
      },
    ],
  },
  {
    issue: 'REL-88',
    records: [
      {
        evidence: ev(
          'k9',
          'REL-88:comment:0',
          'Release notes require sign-off from the docs team.',
          '2026-11-18T00:00:00Z',
        ),
        author: 'Kim',
      },
      {
        evidence: ev(
          'k10',
          'REL-88:comment:1',
          'Release notes require sign-off from the docs team.',
          '2026-11-19T00:00:00Z',
        ),
        author: 'Ravi',
      },
      {
        evidence: ev(
          'k15',
          'REL-88:comment:2',
          'Release notes do not require sign-off from the docs team.',
          '2026-11-24T00:00:00Z',
        ),
        author: 'Pat',
      },
    ],
  },
];

const SEED_CONTRACT = {
  flagKey: 'checkout-button',
  subject: 'checkout button',
  hypothesis: 'A green checkout button raises completed checkouts.',
  primaryMetric: 'checkout conversion',
  variants: [
    { key: 'A', description: 'blue (current)', allocation: 0.5 },
    { key: 'B', description: 'green', allocation: 0.5 },
  ],
  guardrails: [{ name: 'refund rate', harm: 'increase' as const }],
  alpha: 0.05,
  power: 0.8,
  baselineRate: 0.1,
  relativeMde: 0.1,
};

let seeded: Promise<void> | null = null;

/** Run the real engine over one fictional issue's history; store findings and certificates. */
async function analyzeOrgIssue(issue: string, evidence: EvidenceRecord[]): Promise<void> {
  const propositions = normalizeAll(evidence);
  const latest = evidence.reduce((m, e) => (e.observedAt > m ? e.observedAt : m), evidence[0]!.observedAt);
  const r = analyze({
    tenantId: LABS_TENANT,
    evidence,
    propositions,
    affectedWork: [{ type: 'jira_issue', key: issue }],
    now: new Date(latest),
  });
  for (const f of r.findings) await store.set(`finding:${LABS_TENANT}:${f.findingId}`, f);
  await core.svc.storeCertificates(
    LABS_TENANT,
    await certifyFindings(r.findings, propositions, evidence, new Date(latest)),
  );
}

export function snapshotLabs(): Array<[string, unknown]> {
  return [...store.data];
}

/** Restore a saved labs store; a non-empty store is already seeded. */
export function restoreLabs(entries: Array<[string, unknown]>): void {
  store.data.clear();
  for (const [k, v] of entries ?? []) store.data.set(k, v);
  if (store.data.size > 0) seeded = Promise.resolve();
}

/** Seed once per page: the org's knowledge, one experiment awaiting launch, and the PAY-142 case. */
export function seedLabsSandbox(): Promise<void> {
  seeded ??= (async () => {
    for (const o of ORG) {
      await core.svc.captureKnowledge(LABS_TENANT, o.issue, o.records);
      await analyzeOrgIssue(
        o.issue,
        o.records.map((r) => r.evidence),
      );
    }
    await core.designExperiment(LABS_TENANT, 'sandbox-analyst', {
      contract: SEED_CONTRACT,
      linkedIssueKey: 'REL-88',
    });
    await syncSandboxCase('PAY-142');
  })();
  return seeded;
}

/** Run the sandbox analysis for an issue and mirror its case and findings into the labs store. */
export async function syncSandboxCase(issueKey: string): Promise<string | null> {
  const res = await runSandboxAnalysis(issueKey);
  if (!res.caseId) return null;
  const c = getSandboxCase(res.caseId);
  if (!c) return null;
  await store.set(`case:${LABS_TENANT}:${c.case.caseId}`, { ...c.case, tenantId: LABS_TENANT });
  for (const f of c.findings) {
    await store.set(`finding:${LABS_TENANT}:${f.findingId}`, f);
    const cert = getSandboxCertificate(f.findingId);
    if (cert) await store.set(`cert:${LABS_TENANT}:${f.findingId}`, cert);
  }
  return c.case.caseId;
}

// ---------------------------------------------------------------------------
// Resolver-shaped calls
// ---------------------------------------------------------------------------

type Handler = (user: string, payload: unknown) => Promise<unknown>;

const HANDLERS: Record<string, Handler> = {
  listExperiments: () => core.listExperiments(LABS_TENANT),
  designExperiment: (u, p) => core.designExperiment(LABS_TENANT, u, p),
  decideExperimentLaunch: (u, p) => core.decideLaunch(LABS_TENANT, u, p),
  recordExperimentObservations: (u, p) => core.recordObservations(LABS_TENANT, u, p),
  getExperimentReadout: (_u, p) => core.readout(LABS_TENANT, p),
  stopExperiment: (u, p) => core.stop(LABS_TENANT, u, p),
  decideExperiment: (u, p) => core.decide(LABS_TENANT, u, p),
  applyExperimentFlag: async () => ({
    status: 'CONFLICT',
    error: 'Flagsmith is not configured in the sandbox',
  }),
  getContinuityRadar: () => core.radar(LABS_TENANT),
  simulateHandover: (u, p) => core.handover(LABS_TENANT, u, p),
  scanKnowledge: async () => ({ status: 'CONFLICT', error: 'The sandbox has no Jira project to scan' }),
  getRoom: (_u, p) => core.getRoom(LABS_TENANT, p),
  postRoomMessage: (u, p) => core.postRoom(LABS_TENANT, u, p),
  fileRoomMotion: (u, p) => core.fileMotion(LABS_TENANT, u, p),
  ruleRoomMotion: (u, p) => core.ruleMotion(LABS_TENANT, u, p),
  labelFinding: async (u, p) => {
    // Sandbox findings live in the sandbox engine; mirror the one being labeled.
    const id = (p as { findingId?: unknown })?.findingId;
    for (const c of listSandboxCases()) {
      const f = getSandboxCase(c.caseId)?.findings.find((x) => x.findingId === id);
      if (f) await store.set(`finding:${LABS_TENANT}:${f.findingId}`, { ...f, tenantId: LABS_TENANT });
    }
    return core.labelFinding(LABS_TENANT, u, p);
  },
  getLabelStats: (u) => core.labelStats(LABS_TENANT, u),
  getVerdictCertificate: (_u, p) => core.certificate(LABS_TENANT, p),
  getProofs: () => core.proofs(LABS_TENANT),
  getFlagDebt: () => core.flagDebt(LABS_TENANT),
};

export async function sandboxLabsCall(name: string, user: string, payload: unknown): Promise<unknown> {
  await seedLabsSandbox();
  const h = HANDLERS[name];
  if (!h) return { status: 'INVALID_INPUT', error: `unknown call ${name}` };
  return h(user, payload);
}

export type TrafficScenario = 'b_wins' | 'no_difference' | 'srm_bug' | 'guardrail_harm';

let seedCounter = 1;

/**
 * Sandbox only: simulate exposures for a running experiment and store them
 * labeled `simulated`. Each scenario exercises a different gate.
 */
export async function simulateSandboxTraffic(
  user: string,
  experimentId: string,
  scenario: TrafficScenario,
  exposures: number,
): Promise<{ status: string; error?: string }> {
  await seedLabsSandbox();
  let e;
  try {
    e = await core.svc.get(LABS_TENANT, experimentId);
  } catch (err) {
    return { status: 'NOT_FOUND', error: (err as Error).message };
  }
  const [a, b] = e.contract.variants;
  const base = e.contract.baselineRate;
  const lift = scenario === 'b_wins' || scenario === 'guardrail_harm' ? 1 + e.contract.relativeMde * 1.5 : 1;
  const rand = mulberry32(seedCounter++ * 7919);
  const primary = simulateTraffic({
    variants: e.contract.variants,
    trueRates: { [a!.key]: base, [b!.key]: Math.min(0.99, base * lift) },
    exposures,
    rand,
    binomial,
    treatmentLoss: scenario === 'srm_bug' ? 0.08 : 0,
  });
  const guardrails: Record<string, { arms: Record<string, { n: number; conversions: number }> }> = {};
  for (const g of e.contract.guardrails) {
    const harm = scenario === 'guardrail_harm' ? (g.harm === 'increase' ? 1.6 : 0.6) : 1;
    guardrails[g.name] = simulateTraffic({
      variants: e.contract.variants,
      trueRates: { [a!.key]: 0.02, [b!.key]: Math.min(0.99, 0.02 * harm) },
      exposures,
      rand,
      binomial,
      treatmentLoss: scenario === 'srm_bug' ? 0.08 : 0,
    });
  }
  try {
    await core.svc.recordObservations(LABS_TENANT, user, experimentId, { primary, guardrails }, 'simulated');
    return { status: 'OK' };
  } catch (err) {
    return { status: 'CONFLICT', error: (err as Error).message };
  }
}
