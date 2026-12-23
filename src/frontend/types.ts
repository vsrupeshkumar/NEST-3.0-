export type IntegrationState =
  'available' | 'recorded' | 'degraded' | 'not-wired' | 'unavailable' | 'declared' | 'not-installed';

export interface HealthStatus {
  app: string;
  version: string;
  integrations: {
    /** The court engine, running in this tab. */
    engine: IntegrationState;
    /** The Meko datapack the decision records and agent plans live in. */
    datapack: IntegrationState;
    contextSearch: IntegrationState;
    memory: IntegrationState;
    traces: IntegrationState;
    mcp: IntegrationState;
  };
  checkedAt: string;
}

export interface FindingView {
  findingId: string;
  type: string;
  status: string;
  explanation: string;
  supportingEvidenceIds: string[];
  confidence: number;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  detectedAt: string;
  affectedWork: Array<{ type: string; key: string }>;
  provenance?: Array<{ evidenceId: string; sourceSystem: string; sourceObjectId: string }>;
}

/** Where the evidence came from beyond the issue itself. */
export interface EvidenceSourcesView {
  linkedIssues: Array<{ key: string; summary: string; relation: string }>;
  designDocs: Array<{ id: string; title: string; webPath: string | null }>;
  skipped: Array<{ source: 'ticket' | 'design doc'; id: string; reason: string }>;
}

/** Collective memory returned with an analysis (src/memory/service.ts). */
export interface ContextItemView {
  evidenceId: string;
  sourceSystem: string;
  sourceObjectId: string;
  tokens: number;
  relevance: number;
  role: string;
  decision: 'sent' | 'rejected';
  reason: string;
}

export interface RecallView {
  findingId: string;
  precedentId: string;
  similarity: number;
  issueKey: string;
  outcome: 'fixed_verified' | 'fixed_unverified' | 'rejected_by_reviewer';
  remedy: { operation: string; expectedChange: string } | null;
  rationale: string | null;
  decidedBy: string;
  learnedAt: string;
  scope: 'private' | 'shared';
}

export interface GapView {
  kind: string;
  detail: string;
  suggestion: string;
  evidenceId?: string;
}

export interface MemoryTotalsView {
  analyses: number;
  tokensInScope: number;
  tokensSent: number;
  recalls: number;
  analysesWithRecall: number;
  gapsReported: number;
}

export type AnalysisMemoryView =
  | {
      available: true;
      context: {
        tokensInScope: number;
        tokensSent: number;
        reduction: number;
        sentCount: number;
        rejectedCount: number;
        verdictPreserved: boolean;
        items: ContextItemView[];
      };
      gaps: GapView[];
      recalls: RecallView[];
      traceId: string;
      why: string;
      totals: MemoryTotalsView;
    }
  | { available: false; error: string };

export interface TraceStepView {
  seq: number;
  at: string;
  actor: string;
  actorKind: 'engine' | 'agent' | 'human' | 'system';
  kind: string;
  summary: string;
  refs: string[];
  passed?: boolean;
  tokens?: { inScope: number; sent: number };
}

export interface TraceView {
  trace: {
    traceId: string;
    issueKey: string;
    createdAt: string;
    verdict: string;
    steps: TraceStepView[];
    snapshotDigest: string;
    snapshotRecords: number;
  };
  why: string;
  drift: { changedAt: string; event: string; by: string | null } | null;
}

export interface PrecedentView {
  id: string;
  detectionType: string;
  claims: [string, string];
  issueKey: string;
  remedy: { operation: string; expectedChange: string } | null;
  outcome: RecallView['outcome'];
  rationale: string | null;
  draftedBy: string;
  decidedBy: string;
  scope: 'private' | 'shared';
  learnedAt: string;
  recalls: number;
}

export interface AnalysisView {
  status: string;
  memory?: AnalysisMemoryView;
  sources?: EvidenceSourcesView;
  issue?: { key: string; summary: string; status: string | null };
  findings?: FindingView[];
  evidenceCount?: number;
  evaluatedAt?: string;
  error?: string;
}
