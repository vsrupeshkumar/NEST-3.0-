import { useEffect, useState } from 'react';
import { invoke } from '../bridge';
import type { AnalysisView, HealthStatus } from '../types';
import { StatusPill, SeverityPill } from '../components/Pills';
import { useSandbox } from '../sandbox/SandboxContext';
import { MemoryPanels } from '../components/MemoryPanels';
import { Icon } from '../components/Icon';
import { CountUp } from '../live/Motion';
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
  /** Analyze this key on arrival (from the command palette); `n` re-runs the same key. */
  autoRun?: { key: string; n: number } | null;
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

  useEffect(() => {
    if (!props.autoRun) return;
    setInputKey(props.autoRun.key);
    void runAnalysis(props.autoRun.key);
  }, [props.autoRun?.n]);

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
        <span className="view-icon">
          <Icon name="courtroom" size={22} />
        </span>
        <div className="eyebrow">Courtroom</div>
        <h1>
          Weigh <em>an issue.</em>
        </h1>
        <p className="muted">No evidence, no verdict.</p>
      </header>

      <section className="card" aria-labelledby="analyze-h">
        <h2 id="analyze-h">Analyze</h2>
        <div className="row">
          <input
            className="input"
            placeholder="Issue key, e.g. PAY-142"
            value={inputKey}
            onChange={(e) => setInputKey(e.target.value)}
            aria-label="Jira issue key"
          />
          <button className="button primary" onClick={() => runAnalysis()} disabled={busy}>
            <Icon name="evidence" size={16} />
            {busy ? 'Analyzing…' : 'Analyze'}
          </button>
        </div>
        {sandbox && (
          <div className="demo-keys" role="group" aria-label="Sandbox demo issues">
            <span className="muted">Try:</span>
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
                <span className="mono">{d.key}</span> {d.label.replace(/\s*\(.*\)$/, '')}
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
            <span className="muted">Sealed summary for a teammate, partner or AI.</span>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="health-h">
        <h2 id="health-h">Health</h2>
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
          <p className="muted">Checking…</p>
        )}
      </section>

      <section className="card" aria-labelledby="stats-h">
        <h2 id="stats-h">Now</h2>
        {stats ? (
          <div className="mini-stats">
            <MiniStat icon="cases" value={stats.cases} label="cases" />
            <MiniStat icon="pending" value={stats.pending} label="to review" />
            <MiniStat icon="executed" value={stats.executed} label="executed" />
            <MiniStat icon="verified" value={stats.verified} label="verified" />
          </div>
        ) : (
          <p className="muted">Counting…</p>
        )}
      </section>

      <section className="card" aria-labelledby="cases-h">
        <h2 id="cases-h">Open cases</h2>
        {recentCases === null && <p className="muted">Loading cases…</p>}
        {recentCases && recentCases.length === 0 && (
          <p className="muted">No cases yet. Analyze an issue above.</p>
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
            Sandbox · {sandboxStoreCounts().cases} cases · {sandboxStoreCounts().findings} findings ·{' '}
            {sandboxStoreCounts().auditEvents} audit events · in memory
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
          <span className="muted">{result.evidenceCount} evidence</span>
        )}
      </div>
      {(result.findings ?? []).length === 0 ? (
        <p className="muted">No conflict found.</p>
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

function MiniStat(props: {
  icon: 'cases' | 'pending' | 'executed' | 'verified';
  value: number;
  label: string;
}) {
  return (
    <div className="mini-stat">
      <Icon name={props.icon} size={16} />
      <b>
        <CountUp value={props.value} />
      </b>
      <span>{props.label}</span>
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
        Weighed this issue only. Link a parent, a related issue or a Confluence page to weigh more.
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
