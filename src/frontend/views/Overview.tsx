import { useEffect, useState } from 'react';
import { invoke } from '../bridge';
import type { AnalysisView, HealthStatus } from '../types';
import { StatusPill, SeverityPill } from '../components/Pills';
import { useSandbox } from '../sandbox/SandboxContext';
import { MemoryPanels } from '../components/MemoryPanels';
import {
  runSandboxAnalysis,
  sandboxStoreCounts,
  listSandboxCases,
  listSandboxProposals,
  SANDBOX_DEMO_KEYS,
} from '../sandbox/sandboxEngine';

interface CaseSummary {
  caseId: string;
  title: string;
  status: string;
  severity: string;
  updatedAt: string;
}

export function Overview(props: {
  issueKey: string | null;
  onHealth: (h: HealthStatus) => void;
  /** Open the Handoff view for an analyzed issue. */
  onHandoff?: (issueKey: string) => void;
}) {
  const { sandbox } = useSandbox();
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisView | null>(null);
  const [busy, setBusy] = useState(false);
  const [inputKey, setInputKey] = useState(props.issueKey ?? '');
  const [recentCases, setRecentCases] = useState<CaseSummary[] | null>(null);
  const [stats, setStats] = useState<{
    cases: number;
    pending: number;
    executed: number;
    verified: number;
  } | null>(null);

  const loadStats = async () => {
    if (sandbox) {
      const proposals = listSandboxProposals();
      setStats({
        cases: sandboxStoreCounts().cases,
        pending: proposals.filter((p) => p.state === 'PENDING_APPROVAL').length,
        executed: proposals.filter((p) => p.state === 'EXECUTED').length,
        verified: proposals.filter((p) => p.verification?.outcome === 'VERIFIED').length,
      });
      return;
    }
    try {
      const [caseRes, proposalRes] = (await Promise.all([invoke('listCases'), invoke('listProposals')])) as [
        { cases: unknown[] },
        { proposals: { state: string; verification?: { outcome: string } }[] },
      ];
      setStats({
        cases: caseRes.cases.length,
        pending: proposalRes.proposals.filter((p) => p.state === 'PENDING_APPROVAL').length,
        executed: proposalRes.proposals.filter((p) => p.state === 'EXECUTED').length,
        verified: proposalRes.proposals.filter((p) => p.verification?.outcome === 'VERIFIED').length,
      });
    } catch {
      setStats(null);
    }
  };

  const loadCases = async () => {
    if (sandbox) {
      setRecentCases(listSandboxCases().slice(0, 5));
      return;
    }
    try {
      const res = (await invoke('listCases')) as { cases: CaseSummary[] };
      setRecentCases(res.cases.slice(0, 5));
    } catch {
      setRecentCases([]);
    }
  };

  const refresh = async () => {
    if (sandbox) {
      // Sandbox health is honest: nothing is wired to live Jira; the engine
      // itself runs in-browser. Integration states say so explicitly.
      const h: HealthStatus = {
        app: 'contextcourt-ai (sandbox)',
        version: 'sandbox',
        integrations: {
          jira: 'not-wired',
          confluence: 'not-wired',
          teamworkGraph: 'not-wired',
          rovoAgent: 'not-wired',
          mcp: 'not-wired',
        },
        checkedAt: new Date().toISOString(),
      };
      setHealth(h);
      props.onHealth(h);
      return;
    }
    try {
      const h = (await invoke('health')) as HealthStatus;
      setHealth(h);
      props.onHealth(h);
    } catch {
      /* surfaced via health state */
    }
  };

  useEffect(() => {
    refresh();
    loadCases();
    loadStats();
  }, [sandbox]);

  const runAnalysis = async (overrideKey?: string) => {
    const rawKey = overrideKey || inputKey || props.issueKey || '';
    if (!rawKey.trim()) return;
    const key = rawKey.toUpperCase();
    setBusy(true);
    try {
      if (sandbox) {
        // The REAL engine runs in-browser over the deterministic fixture for
        // this key — the displayed result is computed, never hardcoded.
        const res = (await runSandboxAnalysis(key)) as AnalysisView;
        setAnalysis(res);
        loadCases();
        loadStats();
        return;
      }
      const res = (await invoke('analyzeIssue', { issueKey: key })) as AnalysisView;
      setAnalysis(res);
      loadCases();
      loadStats();
    } catch (err) {
      setAnalysis({ status: 'ANALYSIS_FAILED', error: String(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="view">
      <header className="view-header">
        <div className="eyebrow">Courtroom</div>
        <h1>Weigh the evidence on an issue.</h1>
        <p className="muted">
          Evidence-driven contradiction analysis. No evidence → no verified contradiction.
        </p>
      </header>

      <section className="card" aria-labelledby="analyze-h">
        <h2 id="analyze-h">Run analysis</h2>
        <div className="row">
          <input
            className="input"
            placeholder="Jira issue key, e.g. PAY-142"
            value={inputKey}
            onChange={(e) => setInputKey(e.target.value)}
            aria-label="Jira issue key"
          />
          <button className="button primary" onClick={() => runAnalysis()} disabled={busy}>
            {busy ? 'Analyzing…' : 'Analyze issue'}
          </button>
        </div>
        {sandbox && (
          <div className="demo-keys" role="group" aria-label="Sandbox demo issues">
            <span className="muted">Try a demo issue:</span>
            {SANDBOX_DEMO_KEYS.map((d) => (
              <button
                key={d.key}
                className="button subtle demo-key"
                disabled={busy}
                title={d.label}
                onClick={() => {
                  setInputKey(d.key);
                  void runAnalysis(d.key);
                }}
              >
                <span className="mono">{d.key}</span> {d.label}
              </button>
            ))}
          </div>
        )}
        {analysis && <AnalysisResult result={analysis} />}
        {analysis?.issue && analysis.status !== 'ANALYSIS_FAILED' && props.onHandoff && (
          <div className="row handoff-cta">
            <button className="button primary" onClick={() => props.onHandoff!(analysis.issue!.key)}>
              Hand this decision off →
            </button>
            <span className="muted">
              A reviewed, sealed summary for a teammate, an outside collaborator or an AI assistant.
            </span>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="health-h">
        <h2 id="health-h">Integration health</h2>
        {health ? (
          <ul className="health-list">
            <li>
              Jira: <StatusPill state={health.integrations.jira} />
            </li>
            {health.integrations.confluence && (
              <li>
                Confluence: <StatusPill state={health.integrations.confluence} />
              </li>
            )}
            <li>
              Teamwork Graph: <StatusPill state={health.integrations.teamworkGraph} />
            </li>
            <li>
              Rovo agent: <StatusPill state={health.integrations.rovoAgent} />
            </li>
            <li>
              MCP tools: <StatusPill state={health.integrations.mcp} />
            </li>
          </ul>
        ) : (
          <p className="muted">Checking integrations…</p>
        )}
      </section>

      <section className="card" aria-labelledby="stats-h">
        <h2 id="stats-h">At a glance</h2>
        {stats ? (
          <ul className="health-list">
            <li>Stored cases: {stats.cases}</li>
            <li>Proposals awaiting review: {stats.pending}</li>
            <li>Executed proposals: {stats.executed}</li>
            <li>Independently verified: {stats.verified}</li>
          </ul>
        ) : (
          <p className="muted">Counting…</p>
        )}
      </section>

      <section className="card" aria-labelledby="cases-h">
        <h2 id="cases-h">Open cases</h2>
        {recentCases === null && <p className="muted">Loading cases…</p>}
        {recentCases && recentCases.length === 0 && (
          <p className="muted">
            No cases yet — an empty state means no analysis has detected a contradiction. Run an analysis
            above{sandbox ? ' (sandbox analyses create real in-memory cases)' : ''}.
          </p>
        )}
        {recentCases && recentCases.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>Case</th>
                <th>Title</th>
                <th>Status</th>
                <th>Severity</th>
              </tr>
            </thead>
            <tbody>
              {recentCases.map((c) => (
                <tr key={c.caseId}>
                  <td className="mono">{c.caseId}</td>
                  <td>{c.title}</td>
                  <td>
                    <span className={`pill status-${c.status.toLowerCase()}`}>{c.status}</span>
                  </td>
                  <td>
                    <span className={`pill severity-${c.severity.toLowerCase()}`}>{c.severity}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {sandbox && (
          <p className="muted">
            Sandbox engine this session: {sandboxStoreCounts().cases} case(s), {sandboxStoreCounts().findings}{' '}
            finding(s), {sandboxStoreCounts().auditEvents} audit event(s) — all computed by the real engine,
            stored in memory.
          </p>
        )}
      </section>
    </div>
  );
}

export function AnalysisResult({ result }: { result: AnalysisView }) {
  if (result.status === 'ANALYSIS_FAILED') {
    return (
      <div className="alert error" role="alert">
        Analysis failed: {result.error ?? 'unknown error'}
      </div>
    );
  }
  return (
    <div className="analysis-result">
      <div className="row">
        <StatusPill state={result.status.toLowerCase() as never} />
        {result.issue && (
          <span className="muted">
            {result.issue.key} — {result.issue.summary}
          </span>
        )}
        {typeof result.evidenceCount === 'number' && (
          <span className="muted">{result.evidenceCount} evidence record(s)</span>
        )}
      </div>
      {(result.findings ?? []).length === 0 ? (
        <p className="muted">No contradiction candidates found in the accessible evidence.</p>
      ) : (
        <ul className="finding-list">
          {(result.findings ?? []).map((f) => (
            <li key={f.findingId} className="finding">
              <SeverityPill severity={f.severity} />
              <StatusPill state={f.status.toLowerCase().replace(/_/g, '-') as never} />
              <span className="mono muted">{f.type.replace(/_/g, ' ')}</span>
              {crossSource(f) && <span className="source-chip">cross-source</span>}
              <span>{f.explanation}</span>
            </li>
          ))}
        </ul>
      )}
      {result.sources && <EvidenceSources sources={result.sources} />}
      {result.memory && (
        <MemoryPanels
          key={result.memory.available ? result.memory.traceId : 'x'}
          memory={result.memory}
          issueKey={result.issue?.key}
        />
      )}
    </div>
  );
}

/** A finding whose two sides come from different objects or systems. */
function crossSource(f: AnalysisView['findings'] extends Array<infer F> | undefined ? F : never): boolean {
  const p = f.provenance ?? [];
  const systems = new Set(p.map((x) => x.sourceSystem));
  const roots = new Set(p.map((x) => x.sourceObjectId.split(':')[0]));
  return systems.size > 1 || roots.size > 1;
}

function EvidenceSources({ sources }: { sources: NonNullable<AnalysisView['sources']> }) {
  const { linkedIssues, confluencePages, skipped } = sources;
  if (!linkedIssues.length && !confluencePages.length && !skipped.length) {
    return (
      <p className="muted sources-note">
        Weighed the issue itself. Link a parent issue, related issues or a Confluence decision page to weigh
        where the team decided, too.
      </p>
    );
  }
  return (
    <div className="evidence-sources" aria-label="Evidence sources">
      <span className="eyebrow">also weighed</span>
      <ul>
        {linkedIssues.map((l) => (
          <li key={`j-${l.key}`}>
            <span className="source-chip jira">Jira</span> <b className="mono">{l.key}</b> {l.summary}{' '}
            <span className="muted">({l.relation})</span>
          </li>
        ))}
        {confluencePages.map((pg) => (
          <li key={`c-${pg.id}`}>
            <span className="source-chip confluence">Confluence</span> <b>{pg.title}</b>{' '}
            <span className="muted mono">page {pg.id}</span>
          </li>
        ))}
        {skipped.map((sk) => (
          <li key={`s-${sk.source}-${sk.id}`} className="muted">
            <span className="source-chip skipped">skipped</span> {sk.source} {sk.id}: {sk.reason}
          </li>
        ))}
      </ul>
    </div>
  );
}
