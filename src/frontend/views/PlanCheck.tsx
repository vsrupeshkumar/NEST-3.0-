/**
 * Plan check: hold proposed work against what the team already decided,
 * before anyone builds it.
 *
 * Paste a plan (a coding agent's plan, a pull request description, a new
 * ticket). The engine pairs its claims with the decisions on record for the
 * issue and answers STOP, REVIEW, CLEAR or UNCHECKED, quoting both sides.
 * The same check is a Rovo action and an MCP tool (`contextcourt-check-plan`),
 * so a coding agent can call it before it writes code.
 */
import { useState } from 'react';
import { invoke } from '../bridge';
import { useSandbox } from '../sandbox/SandboxContext';
import { sandboxCheckPlan, SANDBOX_DEMO_KEYS } from '../sandbox/sandboxEngine';
import { ContrastLens } from '../components/ContrastLens';
import { Icon } from '../components/Icon';
import type { PlanCheckResult } from '../../core/planCheck';

type Cited<T> = T & { citation: string };
interface PlanCheckResponse {
  status: string;
  error?: string;
  issue?: { key: string; summary: string | null; status: string | null };
  verdict?: PlanCheckResult['verdict'];
  uncheckedReason?: PlanCheckResult['uncheckedReason'];
  summary?: string;
  receipt?: string;
  conflicts?: Array<Cited<PlanCheckResult['conflicts'][number]>>;
  followed?: Array<Cited<PlanCheckResult['followed'][number]>>;
  unchecked?: string[];
  disputes?: Array<PlanCheckResult['disputes'][number] & { citations: string[] }>;
  counts?: PlanCheckResult['counts'];
  plan?: { injectionFlags: string[]; piiRedacted: Record<string, number> };
}

/**
 * Example plans for the sandbox's PAY-150 record, whose two rules agree:
 * "Transfers above $10,000 must be additionally approved by the controller."
 * "Transfers below $1,000 do not require additional approval."
 */
const DEMO_KEY = 'PAY-150';
const EXAMPLES: Array<{ label: string; plan: string }> = [
  {
    label: 'Breaks the rule',
    plan: 'Release the $50,000 vendor payout today so finance can close the month. Transfers above $10,000 do not require additional approval.',
  },
  {
    label: 'Follows the rule',
    plan: 'Hold the payout for sign-off. Transfers above $10,000 must be additionally approved by the controller.',
  },
  {
    label: 'Hedged',
    plan: 'Transfers above $10,000 probably do not require additional approval, but let us confirm.',
  },
  {
    label: 'Not on record',
    plan: 'The onboarding guide is ready for release.',
  },
];

const VERDICT_TEXT: Record<string, { title: string; tone: string; hint: string }> = {
  STOP: {
    title: 'Stop',
    tone: 'stop',
    hint: 'A recorded decision is verifiably contradicted. Change the plan, or ask the decision owner.',
  },
  REVIEW: { title: 'Review', tone: 'review', hint: 'A person must decide. The engine will not guess.' },
  CLEAR: { title: 'Clear', tone: 'clear', hint: 'Compared with recorded decisions; nothing conflicts.' },
  UNCHECKED: {
    title: 'Not checked',
    tone: 'unchecked',
    hint: 'Nothing could be compared. That is not a pass.',
  },
};

const errorText = (e: unknown) => (e instanceof Error ? e.message : 'something went wrong');

export function PlanCheck({ issueKey: initialKey }: { issueKey: string | null }) {
  const { sandbox } = useSandbox();
  // The sandbox opens on a record that agrees with itself, so every verdict can be shown.
  const [issueKey, setIssueKey] = useState(sandbox ? DEMO_KEY : (initialKey ?? ''));
  const [plan, setPlan] = useState(EXAMPLES[0]!.plan);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PlanCheckResponse | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const key = issueKey.trim().toUpperCase();
      const res: PlanCheckResponse = sandbox
        ? await sandboxCheckPlan(key, plan)
        : ((await invoke('checkPlan', { issueKey: key, plan })) as PlanCheckResponse);
      if (res.status !== 'OK') {
        setResult(null);
        setError(res.error ?? res.status);
      } else setResult(res);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const v = result?.verdict ? VERDICT_TEXT[result.verdict] : null;

  return (
    <div className="view plan-view">
      <header className="view-header">
        <span className="view-icon">
          <Icon name="plan" size={22} />
        </span>
        <div className="eyebrow">Plan check</div>
        <h1>
          Check the plan, <em>before the work.</em>
        </h1>
        <p className="muted">
          Paste what a person or a coding agent is about to build. It is held against what the team already
          decided.
        </p>
      </header>

      <section className="card plan-form" aria-label="Plan to check">
        <label className="field">
          <span>Issue whose decisions apply</span>
          {sandbox ? (
            <select className="input" value={issueKey} onChange={(e) => setIssueKey(e.target.value)}>
              {SANDBOX_DEMO_KEYS.map((d) => (
                <option key={d.key} value={d.key}>
                  {d.key}: {d.label}
                </option>
              ))}
            </select>
          ) : (
            <input
              className="input mono"
              value={issueKey}
              onChange={(e) => setIssueKey(e.target.value)}
              placeholder="PAY-142"
              aria-label="Jira issue key"
            />
          )}
        </label>
        <label className="field">
          <span>Plan</span>
          <textarea
            className="input plan-text"
            rows={4}
            maxLength={20000}
            value={plan}
            onChange={(e) => setPlan(e.target.value)}
            aria-label="Plan text"
          />
        </label>
        <div className="row wrap">
          <span className="muted small-print">Try:</span>
          {EXAMPLES.map((ex) => (
            <button
              key={ex.label}
              className={`chip-button${plan === ex.plan ? ' active' : ''}`}
              onClick={() => {
                setPlan(ex.plan);
                setResult(null);
              }}
            >
              {ex.label}
            </button>
          ))}
        </div>
        <div className="row">
          <button
            className="button primary"
            disabled={busy || !plan.trim() || !issueKey.trim()}
            onClick={() => void run()}
          >
            {busy ? 'Checking…' : 'Check plan'}
          </button>
          <span className="muted small-print">Read-only. Nothing is written to Jira or Confluence.</span>
        </div>
      </section>

      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}

      {result && v && (
        <section
          className={`card plan-result verdict-${v.tone}`}
          aria-live="polite"
          data-verdict={result.verdict}
        >
          <div className="plan-verdict">
            <strong className="plan-verdict-word">{v.title}</strong>
            <div>
              <p className="plan-summary">{result.summary}</p>
              <p className="muted small-print">
                {v.hint} · {result.counts?.recordedClaims ?? 0} recorded claims from{' '}
                {result.counts?.decisionSources ?? 0} sources · receipt{' '}
                <span className="mono">{result.receipt}</span>
              </p>
            </div>
          </div>

          {(result.plan?.injectionFlags.length ?? 0) > 0 && (
            <p className="pill warn-pill">
              The plan contained instructions aimed at the checker ({result.plan!.injectionFlags.join(', ')}).
              They were neutralized and ignored.
            </p>
          )}

          {(result.conflicts ?? []).map((c, i) => (
            <div key={i} className="plan-conflict">
              <ContrastLens
                left={{ text: c.decisionQuote, who: 'decided', source: c.citation }}
                right={{ text: c.planQuote, who: 'plan', source: 'this plan' }}
                verdict={`${c.level} · ${c.type.replace(/_/g, ' ')}`}
              />
              <p className="muted small-print">Why: {c.reason}</p>
            </div>
          ))}

          {(result.disputes ?? []).length > 0 && (
            <div className="plan-list">
              <h3>The record disagrees with itself</h3>
              {result.disputes!.map((d, i) => (
                <p key={i}>
                  <q className="quote">{d.quotes[0]}</q> vs <q className="quote">{d.quotes[1]}</q>{' '}
                  <span className="muted small-print">({d.citations.join(' · ')})</span>
                </p>
              ))}
            </div>
          )}

          {(result.followed ?? []).length > 0 && (
            <div className="plan-list">
              <h3>Follows</h3>
              {result.followed!.map((f, i) => (
                <p key={i}>
                  <q className="quote">{f.planQuote}</q>{' '}
                  <span className="muted small-print">matches {f.citation}</span>
                </p>
              ))}
            </div>
          )}

          {(result.unchecked ?? []).length > 0 && (
            <div className="plan-list">
              <h3>Not checked</h3>
              <p className="muted small-print">
                No recorded decision speaks to these claims, so they were not cleared.
              </p>
              {result.unchecked!.map((u, i) => (
                <p key={i}>
                  <q className="quote">{u}</q>
                </p>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="card plan-agents" aria-label="For coding agents">
        <h3>For coding agents</h3>
        <p className="muted">
          The same check is the <span className="mono">contextcourt-check-plan</span> tool on the Atlassian
          MCP server and a Rovo action. Claude Code, Cursor or a Rovo agent calls it before writing code and
          stops on STOP.
        </p>
        <pre className="mono plan-snippet">{`contextcourt-check-plan {
  "issueKey": "${issueKey.trim().toUpperCase() || 'PAY-142'}",
  "plan": "<what the agent is about to do>"
}`}</pre>
      </section>
    </div>
  );
}
