export type IntegrationState =
  'available' | 'degraded' | 'not-wired' | 'unavailable' | 'declared' | 'not-installed';

export interface HealthStatus {
  app: string;
  version: string;
  integrations: {
    jira: IntegrationState;
    /** Optional: older backends did not report Confluence. */
    confluence?: IntegrationState;
    teamworkGraph: IntegrationState;
    rovoAgent: IntegrationState;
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
  confluencePages: Array<{ id: string; title: string; webPath: string | null }>;
  skipped: Array<{ source: 'jira' | 'confluence'; id: string; reason: string }>;
}

export interface AnalysisView {
  status: string;
  sources?: EvidenceSourcesView;
  issue?: { key: string; summary: string; status: string | null };
  findings?: FindingView[];
  evidenceCount?: number;
  evaluatedAt?: string;
  error?: string;
}
